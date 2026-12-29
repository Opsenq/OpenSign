/**
 * Rate Limiting Middleware for Type-3 Integration
 *
 * Enforces rate limits based on external token claims.
 * Limits are per external_user_id.
 * Storage is in-memory (Redis optional for production).
 */

// In-memory rate limit storage
// Structure: { [external_user_id]: { [limitType]: { count, resetTime } } }
const rateLimitStore = new Map();

// Default rate limits (used if not specified in token)
const DEFAULT_RATE_LIMITS = {
  documents_per_day: 50,
  signatures_per_day: 100,
  api_requests_per_min: 60,
  storage_mb: 500,
};

// Rate limit types and their configurations
const RATE_LIMIT_CONFIGS = {
  documents_per_day: {
    windowMs: 24 * 60 * 60 * 1000, // 24 hours
    keyPrefix: 'doc',
  },
  signatures_per_day: {
    windowMs: 24 * 60 * 60 * 1000, // 24 hours
    keyPrefix: 'sig',
  },
  api_requests_per_min: {
    windowMs: 60 * 1000, // 1 minute
    keyPrefix: 'api',
  },
};

// Paths and their associated rate limit types
const PATH_RATE_LIMITS = {
  '/app/functions/signPdf': ['signatures_per_day', 'api_requests_per_min'],
  '/app/functions/batchdocuments': ['documents_per_day', 'api_requests_per_min'],
  '/app/functions/createduplicate': ['documents_per_day', 'api_requests_per_min'],
  '/app/functions/recreatedoc': ['documents_per_day', 'api_requests_per_min'],
  '/app/functions/fileupload': ['api_requests_per_min'],
  '/app/functions/savefile': ['api_requests_per_min'],
  '/app/classes/contracts_Document': ['documents_per_day', 'api_requests_per_min'],
};

// Default rate limit for all API requests
const DEFAULT_PATH_LIMITS = ['api_requests_per_min'];

/**
 * Clean up expired entries periodically
 */
function cleanupExpiredEntries() {
  const now = Date.now();
  for (const [userId, limits] of rateLimitStore.entries()) {
    for (const [limitType, data] of Object.entries(limits)) {
      if (data.resetTime < now) {
        delete limits[limitType];
      }
    }
    if (Object.keys(limits).length === 0) {
      rateLimitStore.delete(userId);
    }
  }
}

// Run cleanup every minute
setInterval(cleanupExpiredEntries, 60 * 1000);

/**
 * Get or create rate limit entry for a user
 */
function getRateLimitEntry(externalUserId, limitType) {
  if (!rateLimitStore.has(externalUserId)) {
    rateLimitStore.set(externalUserId, {});
  }

  const userLimits = rateLimitStore.get(externalUserId);
  const config = RATE_LIMIT_CONFIGS[limitType];

  if (!userLimits[limitType] || userLimits[limitType].resetTime < Date.now()) {
    userLimits[limitType] = {
      count: 0,
      resetTime: Date.now() + config.windowMs,
    };
  }

  return userLimits[limitType];
}

/**
 * Check and increment rate limit
 * @returns {Object} { allowed: boolean, remaining: number, resetTime: number }
 */
function checkRateLimit(externalUserId, limitType, maxLimit) {
  const entry = getRateLimitEntry(externalUserId, limitType);
  // The parent app sends "unlimited" for some plans. Infinity - count is NaN,
  // which made the remaining count and validate response useless.
  if (!Number.isFinite(maxLimit)) {
    return {
      allowed: true,
      remaining: 'unlimited',
      resetTime: entry.resetTime,
      limit: 'unlimited',
      limitType,
    };
  }
  const remaining = Math.max(0, maxLimit - entry.count);

  if (entry.count >= maxLimit) {
    return {
      allowed: false,
      remaining: 0,
      resetTime: entry.resetTime,
      limit: maxLimit,
      limitType,
    };
  }

  entry.count++;

  return {
    allowed: true,
    remaining: remaining - 1,
    resetTime: entry.resetTime,
    limit: maxLimit,
    limitType,
  };
}

/**
 * Get rate limits from token claims or use defaults
 */
function getEffectiveLimits(tokenRateLimits) {
  const limits = { ...DEFAULT_RATE_LIMITS, ...tokenRateLimits };
  for (const [key, value] of Object.entries(limits)) {
    if (value === 'unlimited') limits[key] = Infinity;
  }
  return limits;
}

/**
 * Get applicable rate limit types for a path
 */
function getPathRateLimits(path) {
  // Behind the reverse proxy /api is stripped, so Parse routes arrive as /app/...
  const normalizedPath = path.replace(/^\/api(?=\/)/, '');
  // Check for exact match first
  if (PATH_RATE_LIMITS[normalizedPath]) {
    return PATH_RATE_LIMITS[normalizedPath];
  }

  // Check for partial match (for REST API paths)
  for (const [pattern, limits] of Object.entries(PATH_RATE_LIMITS)) {
    if (normalizedPath.startsWith(pattern)) {
      return limits;
    }
  }

  // Default limits for API paths
  if (normalizedPath.startsWith('/app/')) {
    return DEFAULT_PATH_LIMITS;
  }

  return [];
}

/**
 * Rate limiting middleware
 */
export function rateLimitMiddleware(req, res, next) {
  // Skip if no external user (public paths)
  if (!req.externalUser) {
    return next();
  }

  const { external_user_id, rate_limits: tokenRateLimits } = req.externalUser;
  const effectiveLimits = getEffectiveLimits(tokenRateLimits);
  const applicableLimits = getPathRateLimits(req.path);

  // Check all applicable rate limits
  for (const limitType of applicableLimits) {
    const maxLimit = effectiveLimits[limitType];
    if (maxLimit === undefined || maxLimit === null) continue;

    const result = checkRateLimit(external_user_id, limitType, maxLimit);

    // Set rate limit headers
    res.setHeader(`X-RateLimit-Limit-${limitType}`, String(result.limit));
    res.setHeader(`X-RateLimit-Remaining-${limitType}`, String(result.remaining));
    res.setHeader(`X-RateLimit-Reset-${limitType}`, Math.ceil(result.resetTime / 1000));

    if (!result.allowed) {
      return res.status(429).json({
        error: 'Rate limit exceeded',
        message: `You have exceeded the ${limitType.replace(/_/g, ' ')} limit`,
        code: 'RATE_LIMIT_EXCEEDED',
        limitType: result.limitType,
        limit: result.limit,
        resetTime: result.resetTime,
        retryAfter: Math.ceil((result.resetTime - Date.now()) / 1000),
      });
    }
  }

  next();
}

/**
 * Increment rate limit for a specific type (called from cloud functions)
 * Used when the actual action is performed, not just API call
 */
export function incrementRateLimit(externalUserId, limitType, tokenRateLimits = {}) {
  const effectiveLimits = getEffectiveLimits(tokenRateLimits);
  const maxLimit = effectiveLimits[limitType];

  if (maxLimit === undefined || maxLimit === null || !Number.isFinite(maxLimit)) {
    return { allowed: true };
  }

  return checkRateLimit(externalUserId, limitType, maxLimit);
}

/**
 * Get current rate limit status for a user
 */
export function getRateLimitStatus(externalUserId, tokenRateLimits = {}) {
  const effectiveLimits = getEffectiveLimits(tokenRateLimits);
  const status = {};

  for (const [limitType, maxLimit] of Object.entries(effectiveLimits)) {
    if (!RATE_LIMIT_CONFIGS[limitType]) continue;

    const entry = rateLimitStore.get(externalUserId)?.[limitType];
    if (!Number.isFinite(maxLimit)) {
      status[limitType] = {
        limit: 'unlimited',
        used: entry?.count ?? 0,
        remaining: 'unlimited',
        resetTime: entry?.resetTime ?? null,
      };
      continue;
    }
    if (entry && entry.resetTime > Date.now()) {
      status[limitType] = {
        limit: maxLimit,
        used: entry.count,
        remaining: Math.max(0, maxLimit - entry.count),
        resetTime: entry.resetTime,
      };
    } else {
      status[limitType] = {
        limit: maxLimit,
        used: 0,
        remaining: maxLimit,
        resetTime: Date.now() + RATE_LIMIT_CONFIGS[limitType].windowMs,
      };
    }
  }

  return status;
}

/**
 * Reset rate limits for a user (admin function)
 */
export function resetRateLimits(externalUserId, limitType = null) {
  if (!rateLimitStore.has(externalUserId)) return;

  if (limitType) {
    delete rateLimitStore.get(externalUserId)[limitType];
  } else {
    rateLimitStore.delete(externalUserId);
  }
}

export default rateLimitMiddleware;
