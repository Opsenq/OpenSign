/**
 * External Auth Helpers for Cloud Functions
 *
 * Provides utilities for cloud functions to access external auth context,
 * check features, and enforce rate limits.
 */
import {
  isFeatureEnabled,
  canSendEmail,
  getEffectiveFeatures,
} from '../../services/featureFlagService.js';
import {
  incrementRateLimit,
  getRateLimitStatus,
} from '../../middleware/rateLimitMiddleware.js';

// Environment flag for external auth mode
const EXTERNAL_AUTH_MODE = process.env.EXTERNAL_AUTH_MODE === 'true';

/**
 * Get external user from Parse Cloud Function request
 * @param {Object} request - Parse Cloud Function request
 * @returns {Object|null} External user claims
 */
export function getExternalUser(request) {
  if (!EXTERNAL_AUTH_MODE) return null;

  // Check injected context from middleware
  const context = request.headers?._externalAuthContext;
  if (context?.externalUser) {
    return context.externalUser;
  }

  // Fallback: check custom headers
  const externalUserId = request.headers?.['x-external-user-id'];
  if (externalUserId) {
    return {
      external_user_id: externalUserId,
      email: request.headers['x-external-email'],
      name: request.headers['x-external-name'],
      rate_limits: JSON.parse(request.headers['x-external-rate-limits'] || '{}'),
      features: JSON.parse(request.headers['x-external-features'] || '{}'),
    };
  }

  return null;
}

/**
 * Require external authentication in cloud function
 * Throws Parse.Error if not authenticated
 * @param {Object} request - Parse Cloud Function request
 * @returns {Object} External user claims
 */
export function requireExternalAuth(request) {
  if (!EXTERNAL_AUTH_MODE) {
    // Fall back to standard Parse auth when not in external mode
    if (!request.user) {
      throw new Parse.Error(
        Parse.Error.INVALID_SESSION_TOKEN,
        'User is not authenticated.'
      );
    }
    return null;
  }

  const externalUser = getExternalUser(request);
  if (!externalUser) {
    throw new Parse.Error(
      Parse.Error.INVALID_SESSION_TOKEN,
      'External authentication required'
    );
  }

  return externalUser;
}

/**
 * Check if feature is enabled for the request
 * @param {Object} request - Parse Cloud Function request
 * @param {string} featureName - Name of feature to check
 * @returns {boolean}
 */
export function checkFeature(request, featureName) {
  const externalUser = getExternalUser(request);
  if (!externalUser) return true; // Allow if not in external mode

  return isFeatureEnabled(externalUser.features, featureName);
}

/**
 * Require feature to be enabled
 * Throws Parse.Error if not enabled
 * @param {Object} request - Parse Cloud Function request
 * @param {string} featureName - Name of feature to check
 */
export function requireFeature(request, featureName) {
  if (!checkFeature(request, featureName)) {
    throw new Parse.Error(
      Parse.Error.OPERATION_FORBIDDEN,
      `Feature '${featureName}' is not enabled for your account`
    );
  }
}

/**
 * Check if email can be sent for this request
 * @param {Object} request - Parse Cloud Function request
 * @param {string} emailType - Type of email
 * @returns {boolean}
 */
export function canSendEmailForRequest(request, emailType = 'notification') {
  const externalUser = getExternalUser(request);
  if (!externalUser) return true; // Allow if not in external mode

  return canSendEmail(externalUser.features, emailType);
}

/**
 * Check and increment rate limit
 * @param {Object} request - Parse Cloud Function request
 * @param {string} limitType - Type of rate limit
 * @returns {{ allowed: boolean, remaining?: number }}
 */
export function checkAndIncrementRateLimit(request, limitType) {
  const externalUser = getExternalUser(request);
  if (!externalUser) return { allowed: true };

  return incrementRateLimit(
    externalUser.external_user_id,
    limitType,
    externalUser.rate_limits
  );
}

/**
 * Require rate limit not exceeded
 * Throws Parse.Error if exceeded
 * @param {Object} request - Parse Cloud Function request
 * @param {string} limitType - Type of rate limit
 */
export function requireRateLimit(request, limitType) {
  const result = checkAndIncrementRateLimit(request, limitType);
  if (!result.allowed) {
    throw new Parse.Error(
      Parse.Error.OPERATION_FORBIDDEN,
      `Rate limit exceeded: ${limitType.replace(/_/g, ' ')}`
    );
  }
}

/**
 * Get all features for the request
 * @param {Object} request - Parse Cloud Function request
 * @returns {Object}
 */
export function getFeatures(request) {
  const externalUser = getExternalUser(request);
  if (!externalUser) return {};

  return getEffectiveFeatures(externalUser.features);
}

/**
 * Get rate limit status for the request
 * @param {Object} request - Parse Cloud Function request
 * @returns {Object}
 */
export function getRateLimits(request) {
  const externalUser = getExternalUser(request);
  if (!externalUser) return {};

  return getRateLimitStatus(
    externalUser.external_user_id,
    externalUser.rate_limits
  );
}

/**
 * Check if running in external auth mode
 * @returns {boolean}
 */
export function isExternalAuthMode() {
  return EXTERNAL_AUTH_MODE;
}

/**
 * Get the effective user ID (external or Parse)
 * @param {Object} request - Parse Cloud Function request
 * @returns {string|null}
 */
export function getEffectiveUserId(request) {
  const externalUser = getExternalUser(request);
  if (externalUser) {
    return externalUser.external_user_id;
  }
  return request.user?.id || null;
}

/**
 * Wrapper to conditionally send email based on features
 * @param {Object} request - Parse Cloud Function request
 * @param {string} emailType - Type of email
 * @param {Function} sendFunction - Function to call to send email
 * @returns {Promise<boolean>} Whether email was sent
 */
export async function sendEmailIfAllowed(request, emailType, sendFunction) {
  if (!canSendEmailForRequest(request, emailType)) {
    console.log(`Email type '${emailType}' is disabled for this user`);
    return false;
  }

  try {
    await sendFunction();
    return true;
  } catch (error) {
    console.error(`Failed to send email (${emailType}):`, error.message);
    return false;
  }
}

export default {
  getExternalUser,
  requireExternalAuth,
  checkFeature,
  requireFeature,
  canSendEmailForRequest,
  checkAndIncrementRateLimit,
  requireRateLimit,
  getFeatures,
  getRateLimits,
  isExternalAuthMode,
  getEffectiveUserId,
  sendEmailIfAllowed,
};
