/**
 * User Provisioning Service for Type-3 Integration
 *
 * Auto-provisions users on first valid token.
 * Single-user mode - no org/team/tenant hierarchy.
 * Each external_user_id == one logical user.
 */
import Parse from 'parse/node.js';
import crypto from 'crypto';

// Cache for recently provisioned users (reduces DB lookups)
const userCache = new Map();
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes

// Cache for session tokens (separate from user cache for flexibility)
const sessionTokenCache = new Map();



/**
 * Generate a random password for Parse.User (required but never used)
 */
function generateRandomPassword() {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * Clean up expired cache entries
 */
function cleanupCache() {
  const now = Date.now();
  for (const [key, value] of userCache.entries()) {
    if (value.expiry < now) {
      userCache.delete(key);
    }
  }
  // Also clean up session token cache
  for (const [key, value] of sessionTokenCache.entries()) {
    if (value.expiry < now) {
      sessionTokenCache.delete(key);
    }
  }

}

// Run cleanup every 2 minutes
setInterval(cleanupCache, 2 * 60 * 1000);

/**
 * Find existing Parse user by external_user_id
 */
async function findExistingUser(externalUserId) {
  // Check cache first
  const cached = userCache.get(externalUserId);
  if (cached && cached.expiry > Date.now()) {
    return cached.data;
  }

  // Query Parse.User by username (which is external_user_id)
  const userQuery = new Parse.Query(Parse.User);
  userQuery.equalTo('username', externalUserId);
  const parseUser = await userQuery.first({ useMasterKey: true });

  if (!parseUser) return null;

  // Get extended user record with TenantId included
  const extUserQuery = new Parse.Query('contracts_Users');
  extUserQuery.equalTo('UserId', parseUser);
  extUserQuery.include('TenantId'); // Include tenant pointer
  const extUser = await extUserQuery.first({ useMasterKey: true });

  if (!extUser) return null;

  // Get tenant from the extended user
  const tenant = extUser.get('TenantId');

  const result = { parseUser, extUser, tenant };

  // Cache the result
  userCache.set(externalUserId, {
    data: result,
    expiry: Date.now() + CACHE_TTL,
  });

  return result;
}

/**
 * Create a new Parse user for external user
 */
async function createParseUser(claims) {
  const user = new Parse.User();
  user.set('username', claims.external_user_id);
  user.set('email', claims.email);
  user.set('password', generateRandomPassword());
  user.set('name', claims.name);
  user.set('emailVerified', true); // External auth means verified

  // Note: We don't set authData because we use JWT middleware authentication,
  // not Parse's built-in session-based auth. Setting authData would trigger
  // the ExternalAuth adapter validation which is unnecessary for our flow.

  // Save with master key to bypass validation
  // Use signUp to ensure a valid session is created internally by Parse
  await user.signUp(null, { useMasterKey: true });

  // Cache the session token from signup if available
  const token = user.getSessionToken();
  if (token) {
    sessionTokenCache.set(user.id, {
      token: token,
      expiry: Date.now() + CACHE_TTL
    });
  }



  return user;
}

/**
 * Create a tenant for the external user (required for document ACLs)
 */
async function createTenant(parseUser, claims) {
  const Tenant = Parse.Object.extend('partners_Tenant');
  const tenant = new Tenant();

  tenant.set('UserId', parseUser);
  tenant.set('TenantName', claims.name || 'External User');
  tenant.set('EmailAddress', claims.email);
  tenant.set('IsActive', true);
  tenant.set('CreatedBy', parseUser);

  // Set ACL - user can read their own tenant
  const acl = new Parse.ACL();
  acl.setReadAccess(parseUser.id, true);
  acl.setWriteAccess(parseUser.id, true);
  tenant.setACL(acl);

  await tenant.save(null, { useMasterKey: true });

  return tenant;
}

/**
 * Create extended user record (contracts_Users)
 * Now includes TenantId for proper ACL access
 */
async function createExtendedUser(parseUser, claims, tenant) {
  const ExtUser = Parse.Object.extend('contracts_Users');
  const extUser = new ExtUser();

  // Set required fields including TenantId
  extUser.set('UserId', parseUser);
  extUser.set('Email', claims.email);
  extUser.set('Name', claims.name);
  extUser.set('ExternalUserId', claims.external_user_id);
  extUser.set('UserRole', 'contracts_Admin'); // Admin role for full access
  extUser.set('IsDisabled', false);
  extUser.set('CreatedBy', parseUser);

  // Critical: Set TenantId for document ACL access
  extUser.set('TenantId', tenant);

  // Set ACL - user can read/write their own record
  const acl = new Parse.ACL();
  acl.setPublicReadAccess(false);
  acl.setPublicWriteAccess(false);
  acl.setReadAccess(parseUser.id, true);
  acl.setWriteAccess(parseUser.id, true);
  extUser.setACL(acl);

  await extUser.save(null, { useMasterKey: true });

  return extUser;
}

/**
 * Create default signature record for user
 */
async function createDefaultSignature(parseUser) {
  const Signature = Parse.Object.extend('contracts_Signature');
  const signature = new Signature();

  signature.set('UserId', parseUser);
  signature.set('SignatureName', 'Default');

  // Set ACL
  const acl = new Parse.ACL();
  acl.setReadAccess(parseUser.id, true);
  acl.setWriteAccess(parseUser.id, true);
  signature.setACL(acl);

  await signature.save(null, { useMasterKey: true });

  return signature;
}

/**
 * Provision or get user based on external token claims
 * @param {Object} claims - Validated token claims
 * @returns {Object} { parseUser, extUser }
 */
export async function provisionOrGetUser(claims) {
  const key = claims.external_user_id;
  const pending = provisioningInFlight.get(key);
  if (pending) return pending;

  const work = provisionOrGetUserInner(claims).finally(() => {
    if (provisioningInFlight.get(key) === work) provisioningInFlight.delete(key);
  });
  provisioningInFlight.set(key, work);
  return work;
}

/** Two first requests for one new user must not create two workspaces. */
const provisioningInFlight = new Map();

async function discardOrphanUser(parseUser) {
  // An account made by the old public signup has no workspace. It must not
  // block the real external identity (or let its creator keep a session).
  const sessions = await new Parse.Query(Parse.Session)
    .equalTo('user', parseUser)
    .find({ useMasterKey: true });
  if (sessions.length > 0) {
    await Parse.Object.destroyAll(sessions, { useMasterKey: true });
  }
  await parseUser.destroy({ useMasterKey: true });
}

async function provisionOrGetUserInner(claims) {
  const { external_user_id } = claims;

  // Try to find existing user
  const existing = await findExistingUser(external_user_id);
  if (existing) {
    // Update user info if changed
    await updateUserIfNeeded(existing, claims);

    // Migration: Create tenant if user doesn't have one (for pre-existing external auth users)
    if (!existing.tenant && existing.extUser) {
      console.log(`Creating missing tenant for existing user: ${external_user_id}`);
      const tenant = await createTenant(existing.parseUser, claims);
      existing.extUser.set('TenantId', tenant);
      existing.extUser.set('UserRole', 'contracts_Admin'); // Ensure admin role
      await existing.extUser.save(null, { useMasterKey: true });
      existing.tenant = tenant;

      // Clear cache to refresh with new tenant
      userCache.delete(external_user_id);
    }

    return existing;
  }

  // A Parse username may exist without a workspace (old public signup, or a
  // provisioning run that stopped halfway). It has nothing to keep.
  const orphanQuery = new Parse.Query(Parse.User);
  orphanQuery.equalTo('username', external_user_id);
  const orphan = await orphanQuery.first({ useMasterKey: true });
  if (orphan) {
    console.warn(`Removing orphan user ${orphan.id} before provisioning ${external_user_id}`);
    await discardOrphanUser(orphan);
  }

  // Create new user
  console.log(`Provisioning new user for external_user_id: ${external_user_id}`);

  let result;

  try {
    const parseUser = await createParseUser(claims);

    // Create tenant first (required for document ACLs)
    const tenant = await createTenant(parseUser, claims);

    // Create extended user with tenant reference
    const extUser = await createExtendedUser(parseUser, claims, tenant);

    // Create default signature record
    await createDefaultSignature(parseUser);

    result = { parseUser, extUser, tenant };
  } catch (error) {
    // Handle Race Condition: User created by another request in the meantime
    if (error.code === 202 || error.message.includes('already exists')) {
      console.warn(`Race condition: User ${external_user_id} already exists, fetching...`);
      const existing = await findExistingUser(external_user_id);
      if (existing) {
        await updateUserIfNeeded(existing, claims);
        return existing;
      }
    }
    // Re-throw if it's a real DB error or fallback failed
    console.error('User provisioning failed:', error);
    throw error;
  }

  // Cache the new user
  userCache.set(external_user_id, {
    data: result,
    expiry: Date.now() + CACHE_TTL,
  });

  console.log(`User provisioned successfully: ${external_user_id}`);

  return result;
}

/**
 * Update user info if changed in token
 */
async function updateUserIfNeeded(existing, claims) {
  const { parseUser, extUser } = existing;
  let needsUpdate = false;

  // Check if email changed
  if (parseUser.get('email') !== claims.email) {
    parseUser.set('email', claims.email);
    extUser.set('Email', claims.email);
    needsUpdate = true;
  }

  // Check if name changed
  if (parseUser.get('name') !== claims.name) {
    parseUser.set('name', claims.name);
    extUser.set('Name', claims.name);
    needsUpdate = true;
  }

  if (needsUpdate) {
    await Promise.all([
      parseUser.save(null, { useMasterKey: true }),
      extUser.save(null, { useMasterKey: true }),
    ]);

    // Update cache
    userCache.set(claims.external_user_id, {
      // Keep the tenant: a cache entry without it makes the next request
      // think the user has no tenant and create a second one.
      data: { parseUser, extUser, tenant: existing.tenant },
      expiry: Date.now() + CACHE_TTL,
    });
  }
}

/**
 * Get user by external_user_id (without provisioning)
 */
export async function getUserByExternalId(externalUserId) {
  return findExistingUser(externalUserId);
}

/**
 * Delete user by external_user_id (for cleanup)
 */
export async function deleteUserByExternalId(externalUserId) {
  const existing = await findExistingUser(externalUserId);
  if (!existing) return false;

  const { parseUser, extUser } = existing;

  // Delete related records
  const deleteQueries = [
    // Delete signatures
    new Parse.Query('contracts_Signature').equalTo('UserId', parseUser),
    // Delete contacts created by user
    new Parse.Query('contracts_Contactbook').equalTo('CreatedBy', parseUser),
    // Delete documents created by user
    new Parse.Query('contracts_Document').equalTo('CreatedBy', parseUser),
    // Delete templates created by user
    new Parse.Query('contracts_Template').equalTo('CreatedBy', parseUser),
  ];

  for (const query of deleteQueries) {
    const objects = await query.find({ useMasterKey: true });
    if (objects.length > 0) {
      await Parse.Object.destroyAll(objects, { useMasterKey: true });
    }
  }

  // Delete extended user
  await extUser.destroy({ useMasterKey: true });

  // Delete Parse user
  await parseUser.destroy({ useMasterKey: true });

  // Clear cache
  userCache.delete(externalUserId);

  return true;
}

/**
 * Get or create a session token for a Parse user
 * This allows external auth users to use Parse APIs that require sessions
 * @param {Parse.User} parseUser - The Parse user to create session for
 * @returns {Promise<string>} Session token
 */
export async function getOrCreateSessionToken(parseUser, expiresAt) {
  try {
    const requestedExpiry = expiresAt instanceof Date && !Number.isNaN(expiresAt.getTime()) ? expiresAt : null;
    // Check cache first
    const cached = sessionTokenCache.get(parseUser.id);
    if (cached && cached.expiry > Date.now()) {
      return cached.token;
    }

    // Check if there's an existing session
    const sessionQuery = new Parse.Query(Parse.Session);
    sessionQuery.equalTo('user', parseUser);
    sessionQuery.descending('createdAt');
    const existingSession = await sessionQuery.first({ useMasterKey: true });

    if (existingSession) {
      const token = existingSession.get('sessionToken');
      if (token) {
        // The session must not outlive the external token that created it.
        if (requestedExpiry) {
          const currentExpiry = existingSession.get('expiresAt');
          const current = currentExpiry ? new Date(currentExpiry).getTime() : null;
          if (!current || current < Date.now() + 1_000 || Math.abs(current - requestedExpiry.getTime()) > 1_000) {
            const restController = Parse.CoreManager.getRESTController();
            await restController.request(
              'PUT',
              `classes/_Session/${existingSession.id}`,
              { expiresAt: { __type: 'Date', iso: requestedExpiry.toISOString() } },
              { useMasterKey: true }
            );
          }
        }
        // Cache it
        sessionTokenCache.set(parseUser.id, {
          token: token,
          expiry: Date.now() + CACHE_TTL
        });
        return token;
      }
      console.warn('Found corrupt session (no token). Destroying:', existingSession.id);
      await existingSession.destroy({ useMasterKey: true });
    }

    // Use REST Controller to bypass SDK readonly restrictions on _Session class.
    // We manually generate the token and force it into the DB using Master Key.
    // This is necessary because fetching the session after creation often returns undefined for the token (security/hashing).

    const sessionToken = 'r:' + crypto.randomBytes(24).toString('hex');
    const restController = Parse.CoreManager.getRESTController();
    const sessionExpiry = requestedExpiry ?? new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);

    await restController.request(
      'POST',
      'classes/_Session',
      {
        sessionToken: sessionToken,
        user: { __type: 'Pointer', className: '_User', objectId: parseUser.id },
        createdWith: { action: 'external-auth', authProvider: 'external' },
        restricted: false,
        installationId: null,
        expiresAt: { __type: 'Date', iso: sessionExpiry.toISOString() }
      },
      { useMasterKey: true }
    );



    // Cache the manually generated token
    sessionTokenCache.set(parseUser.id, {
      token: sessionToken,
      expiry: Date.now() + CACHE_TTL
    });

    return sessionToken;
  } catch (error) {
    console.error('Error creating session token (Manual Strategy):', error);
    if (error.code) console.error('Error Code:', error.code);
    return null;
  }
}

/**
 * Clear user cache (for testing)
 */
export function clearUserCache() {
  userCache.clear();
}

export default {
  provisionOrGetUser,
  getUserByExternalId,
  deleteUserByExternalId,
  clearUserCache,
  getOrCreateSessionToken,
};
