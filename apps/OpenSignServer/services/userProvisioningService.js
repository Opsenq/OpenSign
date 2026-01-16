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
const SESSION_CACHE_TTL = 60 * 60 * 1000; // 1 hour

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

  // Get extended user record
  const extUserQuery = new Parse.Query('contracts_Users');
  extUserQuery.equalTo('UserId', parseUser);
  const extUser = await extUserQuery.first({ useMasterKey: true });

  if (!extUser) return null;

  const result = { parseUser, extUser };

  // Cache the result
  userCache.set(externalUserId, {
    data: result,
    expiry: Date.now() + CACHE_TTL,
  });

  return result;
}

/**
 * Create a new Parse user for external user
 * Returns the user and captures the session token from signup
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

  // Capture session token from signup and cache it
  const sessionToken = user.getSessionToken();
  if (sessionToken) {
    sessionTokenCache.set(user.id, {
      token: sessionToken,
      expiry: Date.now() + SESSION_CACHE_TTL,
    });
    console.log(`Cached session token from signup for user: ${claims.external_user_id}`);
  }

  return user;
}

/**
 * Create extended user record (contracts_Users)
 * Minimal fields only - no org/team/tenant
 */
async function createExtendedUser(parseUser, claims) {
  const ExtUser = Parse.Object.extend('contracts_Users');
  const extUser = new ExtUser();

  // Set minimal required fields
  extUser.set('UserId', parseUser);
  extUser.set('Email', claims.email);
  extUser.set('Name', claims.name);
  extUser.set('ExternalUserId', claims.external_user_id);
  extUser.set('UserRole', 'contracts_User'); // Default role
  extUser.set('IsDisabled', false);
  extUser.set('CreatedBy', parseUser);

  // Set ACL - only this user can read/write their own record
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
  const { external_user_id } = claims;

  // Try to find existing user
  const existing = await findExistingUser(external_user_id);
  if (existing) {
    // Update user info if changed
    await updateUserIfNeeded(existing, claims);
    return existing;
  }

  // Create new user
  console.log(`Provisioning new user for external_user_id: ${external_user_id}`);

  let result;

  try {
    const parseUser = await createParseUser(claims);
    const extUser = await createExtendedUser(parseUser, claims);

    // Create default signature record
    await createDefaultSignature(parseUser);

    result = { parseUser, extUser };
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
      data: { parseUser, extUser },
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
export async function getOrCreateSessionToken(parseUser) {
  try {
    // 1. Check session token cache first (fastest)
    const cached = sessionTokenCache.get(parseUser.id);
    if (cached && cached.expiry > Date.now()) {
      return cached.token;
    }

    // 2. Check for existing valid session in database
    const sessionQuery = new Parse.Query(Parse.Session);
    sessionQuery.equalTo('user', parseUser);
    sessionQuery.greaterThan('expiresAt', new Date());
    sessionQuery.descending('createdAt');
    const existingSession = await sessionQuery.first({ useMasterKey: true });

    if (existingSession) {
      const token = existingSession.get('sessionToken');
      if (token) {
        // Cache the found session token
        sessionTokenCache.set(parseUser.id, {
          token: token,
          expiry: Date.now() + SESSION_CACHE_TTL,
        });
        return token;
      }
    }

    // 3. Create a new session using REST Controller
    // Note: Parse REST API doesn't return sessionToken in creation response,
    // so we need to query for it after creation
    const restController = Parse.CoreManager.getRESTController();

    try {
      await restController.request(
        'POST',
        'classes/_Session',
        {
          user: { __type: 'Pointer', className: '_User', objectId: parseUser.id },
          createdWith: { action: 'external-auth', authProvider: 'external' },
          restricted: false,
          installationId: `external-${parseUser.id}-${Date.now()}`,
          expiresAt: { __type: 'Date', iso: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString() }
        },
        { useMasterKey: true }
      );
    } catch (createError) {
      // Log but continue - session might already exist or creation partially succeeded
      console.warn('Session creation via REST may have failed:', createError.message);
    }

    // 4. Query for the session we just created (or any valid session)
    const newSessionQuery = new Parse.Query(Parse.Session);
    newSessionQuery.equalTo('user', parseUser);
    newSessionQuery.greaterThan('expiresAt', new Date());
    newSessionQuery.descending('createdAt');
    const newSession = await newSessionQuery.first({ useMasterKey: true });

    if (newSession) {
      const token = newSession.get('sessionToken');
      if (token) {
        // Cache the new session token
        sessionTokenCache.set(parseUser.id, {
          token: token,
          expiry: Date.now() + SESSION_CACHE_TTL,
        });
        return token;
      }
    }

    // 5. Fallback: Try to get session token directly from user object
    try {
      const userQuery = new Parse.Query(Parse.User);
      const freshUser = await userQuery.get(parseUser.id, { useMasterKey: true });
      const userSessionToken = freshUser.getSessionToken();
      if (userSessionToken) {
        sessionTokenCache.set(parseUser.id, {
          token: userSessionToken,
          expiry: Date.now() + SESSION_CACHE_TTL,
        });
        return userSessionToken;
      }
    } catch (userError) {
      // User fetch failed, continue to error
    }

    console.error('Failed to create or retrieve session token for user:', parseUser.id);
    return null;
  } catch (error) {
    console.error('Error in getOrCreateSessionToken:', error.message);
    console.error('Stack:', error.stack);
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
