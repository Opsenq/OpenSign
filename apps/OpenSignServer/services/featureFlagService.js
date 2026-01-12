/**
 * Feature Flag Service for Type-3 Integration
 *
 * Controls features based on external token claims.
 * Email is disabled by default.
 * Features are derived from token, not stored.
 */

// Default feature flags (conservative defaults - most OFF)
const DEFAULT_FEATURES = {
  esign_enabled: true,
  templates_enabled: false,
  email_notifications_enabled: false,
  email_reminders_enabled: false,
  batch_documents_enabled: false,
  digital_signature_enabled: false,
  audit_certificate_enabled: true,
  contact_book_enabled: true,
  document_forwarding_enabled: false,
  otp_verification_enabled: false,
  webhooks_enabled: false,
};

// Feature dependencies (feature A requires feature B)
const FEATURE_DEPENDENCIES = {
  email_reminders_enabled: ['email_notifications_enabled'],
  batch_documents_enabled: ['templates_enabled'],
};

/**
 * Get effective features from token claims
 * @param {Object} tokenFeatures - Features from token claims
 * @returns {Object} Merged features with defaults
 */
export function getEffectiveFeatures(tokenFeatures = {}) {
  const features = {
    ...DEFAULT_FEATURES,
    ...tokenFeatures,
  };

  // Enforce feature dependencies
  for (const [feature, dependencies] of Object.entries(FEATURE_DEPENDENCIES)) {
    if (features[feature]) {
      for (const dep of dependencies) {
        if (!features[dep]) {
          features[feature] = false;
          console.warn(`Feature ${feature} disabled: requires ${dep}`);
        }
      }
    }
  }

  return features;
}

/**
 * Check if a specific feature is enabled
 * @param {Object} tokenFeatures - Features from token claims
 * @param {string} featureName - Name of the feature to check
 * @returns {boolean}
 */
export function isFeatureEnabled(tokenFeatures, featureName) {
  const features = getEffectiveFeatures(tokenFeatures);
  return features[featureName] === true;
}

/**
 * Check if email sending is allowed
 * @param {Object} tokenFeatures - Features from token claims
 * @param {string} emailType - Type of email (notification, reminder, etc.)
 * @returns {boolean}
 */
export function canSendEmail(tokenFeatures, emailType = 'notification') {
  const features = getEffectiveFeatures(tokenFeatures);

  switch (emailType) {
    case 'reminder':
      return features.email_reminders_enabled;
    case 'notification':
    case 'completion':
    case 'signing_request':
      return features.email_notifications_enabled;
    default:
      return features.email_notifications_enabled;
  }
}

/**
 * Get all feature flags for a user (for frontend)
 * @param {Object} tokenFeatures - Features from token claims
 * @returns {Object}
 */
export function getAllFeatures(tokenFeatures = {}) {
  return getEffectiveFeatures(tokenFeatures);
}

/**
 * Feature gate middleware factory
 * Returns middleware that checks if feature is enabled
 * @param {string} featureName - Name of feature to check
 */
export function requireFeature(featureName) {
  return (req, res, next) => {
    if (!req.externalUser) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'Authentication required',
        code: 'NO_AUTH',
      });
    }

    const features = getEffectiveFeatures(req.externalUser.features);

    if (!features[featureName]) {
      return res.status(403).json({
        error: 'Feature not available',
        message: `The feature '${featureName}' is not enabled for your account`,
        code: 'FEATURE_DISABLED',
        feature: featureName,
      });
    }

    next();
  };
}

/**
 * Check feature in cloud function context
 * Throws Parse.Error if feature not enabled
 * @param {Object} request - Parse Cloud Function request
 * @param {string} featureName - Name of feature to check
 */
export function requireFeatureInCloudFunction(request, featureName) {
  const externalUser = request.headers?._externalAuthContext?.externalUser;

  if (!externalUser) {
    throw new Parse.Error(
      Parse.Error.INVALID_SESSION_TOKEN,
      'External authentication required'
    );
  }

  const features = getEffectiveFeatures(externalUser.features);

  if (!features[featureName]) {
    throw new Parse.Error(
      Parse.Error.OPERATION_FORBIDDEN,
      `Feature '${featureName}' is not enabled for your account`
    );
  }
}

/**
 * Conditional email sender wrapper
 * Only sends email if feature is enabled
 * @param {Object} tokenFeatures - Features from token
 * @param {string} emailType - Type of email
 * @param {Function} sendFunction - Function to call if allowed
 * @returns {Promise<boolean>} Whether email was sent
 */
export async function sendEmailIfEnabled(tokenFeatures, emailType, sendFunction) {
  if (!canSendEmail(tokenFeatures, emailType)) {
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
  getEffectiveFeatures,
  isFeatureEnabled,
  canSendEmail,
  getAllFeatures,
  requireFeature,
  requireFeatureInCloudFunction,
  sendEmailIfEnabled,
};
