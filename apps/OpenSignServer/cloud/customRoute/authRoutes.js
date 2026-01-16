/**
 * Auth Routes for Type-3 Integration
 *
 * Handles token validation and user info endpoints.
 * No login/signup - external token only.
 */
import { validateExternalToken, decodeTokenUnsafe } from '../../auth/externalAuthAdapter.js';
import { provisionOrGetUser, getUserByExternalId, getOrCreateSessionToken } from '../../services/userProvisioningService.js';
import { getAllFeatures } from '../../services/featureFlagService.js';
import { getRateLimitStatus } from '../../middleware/rateLimitMiddleware.js';

/**
 * POST /auth/validate
 * Validates external token and returns user info
 * Called by frontend on app load
 */
export async function validateToken(req, res) {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader) {
      return res.status(401).json({
        valid: false,
        error: 'No authorization token provided',
        code: 'NO_TOKEN',
      });
    }

    // Validate the token
    const claims = validateExternalToken(authHeader);

    // Provision or get user
    const { parseUser, extUser } = await provisionOrGetUser(claims);

    // Get or create Parse session token for this user
    // This is needed for frontend Parse SDK compatibility
    const sessionToken = await getOrCreateSessionToken(parseUser);

    // CRITICAL: If session token creation failed, we cannot proceed
    if (!sessionToken) {
      console.error('Failed to create session token for user:', parseUser.id);
      return res.status(500).json({
        valid: false,
        error: 'Failed to create session. Please try again.',
        code: 'SESSION_CREATE_FAILED',
      });
    }

    console.log('Auth validation successful for user:', parseUser.id, 'sessionToken:', sessionToken.substring(0, 10) + '...');

    // Get effective features
    const features = getAllFeatures(claims.features);

    // Get rate limit status
    const rateLimits = getRateLimitStatus(claims.external_user_id, claims.rate_limits);

    return res.status(200).json({
      valid: true,
      user: {
        id: parseUser.id,
        extUserId: extUser.id,
        externalUserId: claims.external_user_id,
        email: claims.email,
        name: claims.name,
        UserRole: extUser.get('UserRole'),
        TenantId: extUser.get('TenantId'),
      },
      sessionToken, // Parse session token for frontend compatibility
      features,
      rateLimits,
      tokenExpiry: claims.exp ? new Date(claims.exp * 1000).toISOString() : null,
    });
  } catch (error) {
    console.error('Token validation error:', error.message);

    let code = 'INVALID_TOKEN';
    if (error.message.includes('expired')) {
      code = 'TOKEN_EXPIRED';
    }

    return res.status(401).json({
      valid: false,
      error: error.message,
      code,
    });
  }
}

/**
 * GET /auth/me
 * Returns current user info (requires valid token)
 */
export async function getCurrentUser(req, res) {
  try {
    if (!req.externalUser) {
      return res.status(401).json({
        error: 'Not authenticated',
        code: 'NO_AUTH',
      });
    }

    const { external_user_id, email, name, features, rate_limits } = req.externalUser;

    const user = await getUserByExternalId(external_user_id);

    if (!user) {
      return res.status(404).json({
        error: 'User not found',
        code: 'USER_NOT_FOUND',
      });
    }

    return res.status(200).json({
      user: {
        id: user.parseUser.id,
        extUserId: user.extUser.id,
        externalUserId: external_user_id,
        email,
        name,
      },
      features: getAllFeatures(features),
      rateLimits: getRateLimitStatus(external_user_id, rate_limits),
    });
  } catch (error) {
    console.error('Get current user error:', error.message);
    return res.status(500).json({
      error: 'Internal server error',
      code: 'SERVER_ERROR',
    });
  }
}

/**
 * GET /auth/features
 * Returns feature flags for current user
 */
export async function getFeatures(req, res) {
  try {
    if (!req.externalUser) {
      return res.status(401).json({
        error: 'Not authenticated',
        code: 'NO_AUTH',
      });
    }

    return res.status(200).json({
      features: getAllFeatures(req.externalUser.features),
    });
  } catch (error) {
    console.error('Get features error:', error.message);
    return res.status(500).json({
      error: 'Internal server error',
      code: 'SERVER_ERROR',
    });
  }
}

/**
 * GET /auth/rate-limits
 * Returns current rate limit status
 */
export async function getRateLimits(req, res) {
  try {
    if (!req.externalUser) {
      return res.status(401).json({
        error: 'Not authenticated',
        code: 'NO_AUTH',
      });
    }

    const { external_user_id, rate_limits } = req.externalUser;

    return res.status(200).json({
      rateLimits: getRateLimitStatus(external_user_id, rate_limits),
    });
  } catch (error) {
    console.error('Get rate limits error:', error.message);
    return res.status(500).json({
      error: 'Internal server error',
      code: 'SERVER_ERROR',
    });
  }
}

/**
 * GET /health
 * Health check endpoint (public)
 */
export function healthCheck(req, res) {
  return res.status(200).json({
    status: 'ok',
    service: 'opensign',
    timestamp: new Date().toISOString(),
  });
}

/**
 * Debug endpoint to decode token (without validation)
 * Only available in non-production
 */
export function debugToken(req, res) {
  if (process.env.NODE_ENV === 'production') {
    return res.status(404).json({ error: 'Not found' });
  }

  const authHeader = req.headers.authorization;
  if (!authHeader) {
    return res.status(400).json({ error: 'No token provided' });
  }

  const decoded = decodeTokenUnsafe(authHeader);
  return res.status(200).json({ decoded });
}

export default {
  validateToken,
  getCurrentUser,
  getFeatures,
  getRateLimits,
  healthCheck,
  debugToken,
};
