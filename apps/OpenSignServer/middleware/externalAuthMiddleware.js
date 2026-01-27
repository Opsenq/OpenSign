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
  // Document verification page (public)
  '/api/app/functions/getlogobydomain',
];

// Paths that allow guest signer access (partial auth)
const GUEST_SIGNER_PATHS = [
  '/api/app/functions/signPdf',
  '/api/app/functions/getsignedurl',
  '/api/app/functions/getDocument',
  '/api/app/functions/triggerevent',
];

// Parse API paths that handle their own session validation
const PARSE_API_PATHS = [
  '/app',
  '/api/app',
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

  // Get token from Authorization header
  const authHeader = req.headers.authorization;

  // Check for guest signer token (for signing flow)
  const guestToken = req.headers['x-guest-token'];

  // Check for Parse Session Token (for Parse SDK requests)
  // Express lowercases all header names, so this should work
  const sessionToken = req.headers['x-parse-session-token'] || req.get('X-Parse-Session-Token');
  
  // DEBUG: Log what we received
  if (path.includes('contracts_Document')) {
    console.log('[AUTH MIDDLEWARE] Path:', path);
    console.log('[AUTH MIDDLEWARE] Session Token:', sessionToken ? 'FOUND' : 'NOT FOUND');
    console.log('[AUTH MIDDLEWARE] Auth Header:', authHeader ? 'FOUND' : 'NOT FOUND');
    console.log('[AUTH MIDDLEWARE] All Headers:', Object.keys(req.headers));
  }

  // Check for Master Key (for internal tools, migrations, and server-side SDK calls)
  const masterKey = req.headers['x-parse-master-key'];

  // Allow localhost and Docker internal network (for migrations and internal calls)
  const clientIp = req.ip || '';
  const realIp = req.headers['x-real-ip'] || '';
  const isLocalhost = clientIp === '127.0.0.1' ||
    clientIp === '::1' ||
    realIp === '127.0.0.1' ||
    clientIp.startsWith('172.') ||  // Docker bridge network
    clientIp.startsWith('::ffff:172.') ||  // IPv6-mapped Docker IP
    realIp.startsWith('172.');

  // FIX: If we have a Parse Session Token, skip JWT validation entirely
  // Parse Server will validate the session token itself (which doesn't expire like JWT)
  if (sessionToken) {
    return next();
  }

  if (!authHeader && !guestToken) {
    // Whitelist localhost for internal maintenance
    if (isLocalhost) {
      return next();
    }

    // If using Master Key, let it pass to Parse Server (it verifies the key)
    if (masterKey) {
      return next();
    }

    // Check if this is a standard Parse API call with valid session or from trusted origin
    if (matchesPath(path, PARSE_API_PATHS)) {
      // Check for trusted origin/referer - internal requests may not have 'origin' but have 'referer'
      const origin = req.headers['origin'] || '';
      const referer = req.headers['referer'] || '';
      const hasParseAppId = req.headers['x-parse-application-id'] === 'opensign';
      const isTrustedSource = origin.includes('esign.opsenq.com') || referer.includes('esign.opsenq.com');

      // CRITICAL FIX: Do NOT bypass if we have an external auth header (JWT)
      // We want to validate the JWT and swap it for a session token even if it looks like a Parse request
      const hasExternalAuth = !!(authHeader || guestToken);

      // If from internal/trusted domain or has valid Parse App ID, let Parse handle it
      // BUT ONLY IF we don't have an external token we need to process
      if ((sessionToken || isTrustedSource || hasParseAppId || isLocalhost) && !hasExternalAuth) {
        return next();
      }
    }

    // Check if this is a guest signer path with valid guest context
    if (matchesPath(path, GUEST_SIGNER_PATHS) && req.body?.guestSignerId) {
      // Allow guest signer flow - will be validated in cloud function
      req.isGuestSigner = true;
      return next();
    }

    console.error(`Blocking Request to ${req.method} ${req.originalUrl}. Headers:`, JSON.stringify(req.headers, null, 2));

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
    const sessionToken = await getOrCreateSessionToken(parseUser);

    if (sessionToken) {
      // Set headers for Parse Server to recognize the user
      req.headers['x-parse-session-token'] = sessionToken;
    }

    next();
  } catch (error) {
    console.error('External auth middleware error:', error.message);

    // Determine appropriate error code
    let code = 'AUTH_ERROR';
    let status = 401;

    if (error.message.includes('expired')) {
      code = 'TOKEN_EXPIRED';
    } else if (error.message.includes('Invalid token')) {
      code = 'INVALID_TOKEN';
    }

    return res.status(status).json({
      error: 'Unauthorized',
      message: error.message,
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
