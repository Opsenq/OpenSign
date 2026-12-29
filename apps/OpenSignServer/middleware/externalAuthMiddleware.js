/**
 * External Auth Middleware for Type-3 Integration
 *
 * Validates external JWT token on every request.
 * Token is passed via Authorization header.
 * Token is NOT stored - validated fresh each request.
 */
import { validateExternalToken } from '../auth/externalAuthAdapter.js';
import { provisionOrGetUser, getOrCreateSessionToken } from '../services/userProvisioningService.js';

// Paths that don't require authentication
const PUBLIC_PATHS = [
  '/',
  '/health',
  '/api/health',
  '/auth/validate',
  '/api/auth/validate',
  // Calls a visitor's browser/Parse SDK makes before it has a session:
  // branding on the login/guest pages and the guest signing start.
  '/app/functions/getlogobydomain',
  '/api/app/functions/getlogobydomain',
  '/app/functions/getDocument',
  '/api/app/functions/getDocument',
  '/app/functions/linkcontacttodoc',
  '/api/app/functions/linkcontacttodoc',
  '/app/functions/SendOTPMailV1',
  '/api/app/functions/SendOTPMailV1',
  '/app/functions/AuthLoginAsMail',
  '/api/app/functions/AuthLoginAsMail',
  '/app/functions/triggerevent',
  '/api/app/functions/triggerevent',
  // Guest signing without OTP: the signer has no Parse session yet, so the
  // same calls the old proxy setup let through must stay reachable.
  '/app/functions/gettenant',
  '/api/app/functions/gettenant',
  '/app/functions/updatecontacttour',
  '/api/app/functions/updatecontacttour',
  '/app/functions/signPdf',
  '/api/app/functions/signPdf',
  '/app/functions/getsignedurl',
  '/api/app/functions/getsignedurl',
];

// Paths that allow guest signer access (partial auth)
const GUEST_SIGNER_PATHS = [
  '/app/functions/signPdf',
  '/api/app/functions/signPdf',
  '/app/functions/getsignedurl',
  '/api/app/functions/getsignedurl',
  '/app/functions/getDocument',
  '/api/app/functions/getDocument',
  '/app/functions/triggerevent',
  '/api/app/functions/triggerevent',
];

/**
 * Check if path matches any pattern in the list
 */
function matchesPath(requestPath, patterns) {
  return patterns.some(pattern => {
    if (pattern.endsWith('*')) {
      return requestPath.startsWith(pattern.slice(0, -1));
    }
    return requestPath === pattern || requestPath.startsWith(pattern + '/');
  });
}

/**
 * Main authentication middleware
 * Validates external token and attaches user to request
 */
export async function externalAuthMiddleware(req, res, next) {
  const path = req.path;

  // Allow public paths without auth
  if (matchesPath(path, PUBLIC_PATHS)) {
    return next();
  }
  
  // Check for Parse Session Token (for Parse SDK requests)
  // Express lowercases all header names
  const sessionToken = req.headers['x-parse-session-token'];
  
  // CRITICAL FIX: If we have a Parse Session Token, bypass external auth middleware completely
  // Let Parse Server handle the authentication via its own session validation
  if (sessionToken) {
    console.log('[AUTH BYPASS] Parse session token found, skipping external auth');
    return next();
  }

  // Get token from Authorization header
  const authHeader = req.headers.authorization;

  // Check for guest signer token (for signing flow)
  const guestToken = req.headers['x-guest-token'];

  // Check for Master Key (for internal tools, migrations, and server-side SDK calls)
  const masterKey = req.headers['x-parse-master-key'];

  if (!authHeader && !guestToken) {
    // If using Master Key, let it pass to Parse Server (it verifies the key)
    if (masterKey) {
      return next();
    }

    // Check if this is a guest signer path with valid guest context
    if (matchesPath(path, GUEST_SIGNER_PATHS) && req.body?.guestSignerId) {
      // Allow guest signer flow - will be validated in cloud function
      req.isGuestSigner = true;
      return next();
    }

    console.error(`Blocking Request to ${req.method} ${req.originalUrl}.`);

    return res.status(401).json({
      error: 'Unauthorized',
      message: 'No authorization token provided',
      code: 'NO_TOKEN',
    });
  }

  try {
    // Validate the external token
    const claims = validateExternalToken(authHeader || guestToken);

    // Attach external user claims to request
    req.externalUser = claims;

    // Provision or get the user (auto-creates on first request)
    const { parseUser, extUser } = await provisionOrGetUser(claims);

    // Attach Parse user reference to request for cloud functions
    req.externalParseUserId = parseUser.id;
    req.externalExtUserId = extUser.id;

    // Get or create a session token for this user
    // This is required for Parse APIs that need session authentication
    const sessionToken = await getOrCreateSessionToken(
      parseUser,
      claims.exp ? new Date(claims.exp * 1000) : undefined
    );

    if (sessionToken) {
      // Set headers for Parse Server to recognize the user
      req.headers['x-parse-session-token'] = sessionToken;
    }

    next();
  } catch (error) {
    const message = typeof error?.message === 'string'
      ? error.message
      : String(error?.message ?? error ?? 'Authentication failed');
    console.error('External auth middleware error:', message);

    // Determine appropriate error code
    let code = 'AUTH_ERROR';
    let status = 401;

    if (message.includes('expired')) {
      code = 'TOKEN_EXPIRED';
    } else if (message.includes('Invalid token')) {
      code = 'INVALID_TOKEN';
    }

    return res.status(status).json({
      error: 'Unauthorized',
      message,
      code,
    });
  }
}

/**
 * Middleware to inject external user into Parse Cloud Function context
 * This runs before Parse Server processes the request
 */
export function injectExternalUserContext(req, res, next) {
  if (req.externalUser) {
    // Store in a way Parse Cloud Functions can access
    req._externalAuthContext = {
      externalUser: req.externalUser,
      parseUserId: req.externalParseUserId,
      extUserId: req.externalExtUserId,
    };
  }
  next();
}

/**
 * Helper to get external user from request in cloud functions
 * @param {Object} request - Parse Cloud Function request
 * @returns {Object|null} External user claims
 */
export function getExternalUserFromRequest(request) {
  // Check if external auth context was injected
  if (request.headers?._externalAuthContext) {
    return request.headers._externalAuthContext.externalUser;
  }

  // Fallback: check raw headers for external user ID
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

export default externalAuthMiddleware;
