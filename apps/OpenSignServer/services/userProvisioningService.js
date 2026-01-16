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
 * IMPORTANT: Uses signUp() instead of save() to create a valid Parse session
 */
async function createParseUser(claims) {
  const user = new Parse.User();
  user.set('username', claims.external_user_id);
  user.set('email', claims.email);
  user.set('password', generateRandomPassword());
  user.set('name', claims.name);
  user.set('emailVerified', true); // External auth means verified

  // CRITICAL FIX: Use signUp() instead of save()
  // signUp() creates BOTH the user AND a valid Parse session that the
  // Parse Server recognizes. save() only creates the user without a session,
  // and manually inserted sessions into _Session are not recognized by
  // Parse Server's internal session cache/validation.
  try {
    await user.signUp(null, { useMasterKey: true });
    console.log('User signed up successfully:', user.id, 'sessionToken exists:', !!user.getSessionToken());
  } catch (signUpError) {
    // If signUp fails (e.g., duplicate username), fall back to save
    // This handles the case where user already exists in some edge case
    if (signUpError.code === 202) { // Username already taken
      console.log('User already exists, using save instead of signUp');
      await user.save(null, { useMasterKey: true });
    } else {
      throw signUpError;
    }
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

  const parseUser = await createParseUser(claims);
  const extUser = await createExtendedUser(parseUser, claims);

  // Create default signature record
  await createDefaultSignature(parseUser);

  const result = { parseUser, extUser };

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
    // FIRST: Check if user already has a session token from signUp()
    // This is the most reliable session token as it's created by Parse internally
    const existingToken = parseUser.getSessionToken();
    if (existingToken) {
      console.log('Using session token from signUp() for user:', parseUser.id);
      return existingToken;
    }

    // Check if there's an existing VALID (non-expired) session in the database
    const sessionQuery = new Parse.Query(Parse.Session);
    sessionQuery.equalTo('user', parseUser);
    sessionQuery.greaterThan('expiresAt', new Date()); // Only get non-expired sessions
    sessionQuery.descending('createdAt');
    const existingSession = await sessionQuery.first({ useMasterKey: true });

    if (existingSession) {
      console.log('Returning existing valid session from DB for user:', parseUser.id);
      return existingSession.get('sessionToken');
    }

    // No valid session exists - we need to create one
    // The safest way is to log the user in again to get a proper session
    console.log('No valid session found, creating new session via logIn for user:', parseUser.id);

    // We can use Parse.User.logIn with the stored password... but we don't have it
    // Instead, we'll create a session using the master key approach
    // This is a fallback for edge cases where signUp() wasn't used

    // Clean up any expired sessions for this user
    const expiredQuery = new Parse.Query(Parse.Session);
    expiredQuery.equalTo('user', parseUser);
    expiredQuery.lessThanOrEqualTo('expiresAt', new Date());
    const expiredSessions = await expiredQuery.find({ useMasterKey: true });
    if (expiredSessions.length > 0) {
      console.log(`Cleaning up ${expiredSessions.length} expired sessions for user:`, parseUser.id);
      await Parse.Object.destroyAll(expiredSessions, { useMasterKey: true });
    }

    // Create a new session - this is a fallback for existing users who were
    // created with save() instead of signUp()
    const Session = Parse.Object.extend('_Session');
    const session = new Session();

    const sessionToken = 'r:' + crypto.randomBytes(24).toString('hex');

    session.set('sessionToken', sessionToken);
    session.set('user', parseUser);
    session.set('createdWith', { action: 'external-auth', authProvider: 'external' });
    session.set('restricted', false);
    session.set('installationId', null);
    session.set('expiresAt', new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)); // 1 year

    const acl = new Parse.ACL();
    acl.setPublicReadAccess(false);
    acl.setPublicWriteAccess(false);
    acl.setReadAccess(parseUser.id, true);
    acl.setWriteAccess(parseUser.id, true);
    session.setACL(acl);

    await session.save(null, { useMasterKey: true });

    console.log('Created fallback session for user:', parseUser.id, 'token prefix:', sessionToken.substring(0, 10));

    return sessionToken;
  } catch (error) {
    console.error('Error creating session token:', error.message, error);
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
