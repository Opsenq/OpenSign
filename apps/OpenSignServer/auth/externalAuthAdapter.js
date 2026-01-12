/**
 * External Auth Adapter for Type-3 Redirect-based Integration
 *
 * This adapter validates external JWT tokens and provisions users automatically.
 * Token is the source of truth - no Parse session logic.
 */
import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
dotenv.config({ quiet: true });

// Configuration from environment
const EXTERNAL_JWT_SECRET = process.env.EXTERNAL_JWT_SECRET;
const EXTERNAL_JWT_PUBLIC_KEY = process.env.EXTERNAL_JWT_PUBLIC_KEY;
const EXTERNAL_JWT_ALGORITHM = process.env.EXTERNAL_JWT_ALGORITHM || 'HS256';
const EXTERNAL_JWT_ISSUER = process.env.EXTERNAL_JWT_ISSUER;
const EXTERNAL_JWT_AUDIENCE = process.env.EXTERNAL_JWT_AUDIENCE || 'opensign';

/**
 * Validates the external JWT token
 * @param {string} token - The JWT token from Authorization header
 * @returns {Object} Decoded token claims
 * @throws {Error} If token is invalid
 */
export function validateExternalToken(token) {
  if (!token) {
    throw new Error('No token provided');
  }

  // Remove 'Bearer ' prefix if present
  const cleanToken = token.startsWith('Bearer ') ? token.slice(7) : token;

  const verifyOptions = {
    algorithms: [EXTERNAL_JWT_ALGORITHM],
  };

  // Add issuer validation if configured
  if (EXTERNAL_JWT_ISSUER) {
    verifyOptions.issuer = EXTERNAL_JWT_ISSUER;
  }

  // Add audience validation if configured
  if (EXTERNAL_JWT_AUDIENCE) {
    verifyOptions.audience = EXTERNAL_JWT_AUDIENCE;
  }

  // Use public key for RSA/EC algorithms, secret for HMAC
  const secret = EXTERNAL_JWT_ALGORITHM.startsWith('RS') || EXTERNAL_JWT_ALGORITHM.startsWith('ES')
    ? EXTERNAL_JWT_PUBLIC_KEY
    : EXTERNAL_JWT_SECRET;

  if (!secret) {
    throw new Error('JWT secret/public key not configured');
  }

  try {
    const decoded = jwt.verify(cleanToken, secret, verifyOptions);

    // Validate required claims
    if (!decoded.external_user_id) {
      throw new Error('Token missing required claim: external_user_id');
    }
    if (!decoded.email) {
      throw new Error('Token missing required claim: email');
    }

    return {
      external_user_id: decoded.external_user_id,
      email: decoded.email.toLowerCase().trim(),
      name: decoded.name || decoded.email.split('@')[0],
      rate_limits: decoded.rate_limits || {},
      features: decoded.features || {},
      exp: decoded.exp,
      iat: decoded.iat,
      iss: decoded.iss,
      aud: decoded.aud,
    };
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      throw new Error('Token has expired');
    }
    if (error.name === 'JsonWebTokenError') {
      throw new Error(`Invalid token: ${error.message}`);
    }
    throw error;
  }
}

/**
 * Parse Server Auth Adapter for external authentication
 * Used when Parse needs to validate authData
 */
export const ExternalAuth = {
  /**
   * Validates auth data from external provider
   * @param {Object} authData - Contains external_user_id and token
   * @returns {Promise<void>}
   */
  validateAuthData: async (authData) => {
    try {
      if (!authData.id || !authData.token) {
        throw new Parse.Error(
          Parse.Error.OBJECT_NOT_FOUND,
          'External auth requires id and token'
        );
      }

      const claims = validateExternalToken(authData.token);

      // Verify the id matches the token's external_user_id
      if (claims.external_user_id !== authData.id) {
        throw new Parse.Error(
          Parse.Error.OBJECT_NOT_FOUND,
          'Token external_user_id does not match auth id'
        );
      }

      return;
    } catch (error) {
      console.error('External auth validation failed:', error.message);
      throw new Parse.Error(
        Parse.Error.OBJECT_NOT_FOUND,
        `External auth is invalid: ${error.message}`
      );
    }
  },

  /**
   * Validates the app configuration
   * @returns {Promise<void>}
   */
  validateAppId: () => {
    return Promise.resolve();
  },
};

/**
 * Extract token claims without full validation (for debugging)
 * @param {string} token
 * @returns {Object|null}
 */
export function decodeTokenUnsafe(token) {
  try {
    const cleanToken = token.startsWith('Bearer ') ? token.slice(7) : token;
    return jwt.decode(cleanToken);
  } catch {
    return null;
  }
}

export default ExternalAuth;
