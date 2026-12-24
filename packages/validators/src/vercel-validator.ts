/**
 * Vercel Validator — Vercel Deployment Compliance Extension
 *
 * Validates Next.js app configuration for Vercel deployment best practices.
 * Covers vercel.json / vercel.ts, Next.js config, Fluid Compute Node.js runtimes
 * (nodejs22.x, nodejs24.x, nodejs26.x), Global Config (formerly Edge Config),
 * Vercel Schedules (replacing legacy Cron Jobs), headers, redirects, and
 * deprecated Edge Runtime checks.
 *
 * Official References:
 * - Vercel Project Configuration: https://vercel.com/docs/project-configuration
 * - vercel.json Reference: https://vercel.com/docs/project-configuration/vercel-json
 * - Vercel Schedules: https://vercel.com/docs/schedules
 * - Global Config: https://vercel.com/changelog/edge-config-is-now-global-config
 * - Node.js 26 LTS on Vercel: https://vercel.com/changelog/node-js-26-lts-is-now-generally-available-on-vercel
 * - Edge Runtime Deprecation: https://vercel.com/docs/functions/runtimes/edge
 * - Next.js on Vercel: https://vercel.com/docs/frameworks/nextjs
 *
 * Spec: PPP.md §4 (Deployment Validation), PAI-MEM-SPEC.md §7 (Trust-Gate)
 */

export type VercelNodeRuntime = 'nodejs22.x' | 'nodejs24.x' | 'nodejs26.x';
export type VercelDeprecatedRuntime = 'nodejs18.x' | 'nodejs20.x' | 'edge';
export type VercelScheduleHttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD';

const SUPPORTED_NODE_RUNTIMES = new Set<string>(['nodejs22.x', 'nodejs24.x', 'nodejs26.x']);
const DEPRECATED_NODE_RUNTIMES = new Set<string>(['nodejs18.x', 'nodejs20.x']);
const SCHEDULE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/;

export interface VercelConfig {
  /** Whether vercel.json (or vercel.ts) exists and is valid */
  hasVercelJson: boolean;
  /** Framework detection (nextjs, remix, astro, etc.) */
  framework?: string;
  /** Build command override */
  buildCommand?: string;
  /** Output directory */
  outputDirectory?: string;
  /** Development command */
  devCommand?: string;
  /** Install command */
  installCommand?: string;
  /** Regions for deployment */
  regions?: string[];
  /** Function configuration */
  functions?: VercelFunctionConfig[];
  /** Headers configuration */
  headers?: VercelHeaderConfig[];
  /** Redirects configuration */
  redirects?: VercelRedirectConfig[];
  /** Rewrites configuration */
  rewrites?: VercelRewriteConfig[];
  /** Clean URLs */
  cleanUrls?: boolean;
  /** Trailing slash handling */
  trailingSlash?: boolean;
  /** Global Config integration (@vercel/global-config, renamed from Edge Config in July 2026) */
  globalConfig?: VercelGlobalConfig;
  /** @deprecated Use `globalConfig` instead. Retained for backward compatibility. */
  edgeConfig?: VercelEdgeConfig;
  /** Vercel Schedules (replaces legacy `crons`) */
  schedules?: Record<string, VercelScheduleConfig>;
  /** @deprecated Legacy Cron Jobs. Migrate to `schedules` and remove `crons`. */
  crons?: VercelCronConfig[];
  /** Environment variables (validated at deploy) */
  envVars?: string[];
  /** Secrets (validated at deploy) */
  secrets?: string[];
}

export interface VercelFunctionConfig {
  /** Function path pattern */
  source: string;
  /** Runtime: 'nodejs22.x', 'nodejs24.x', 'nodejs26.x' (deprecated: 'nodejs18.x', 'nodejs20.x', 'edge') */
  runtime?: VercelNodeRuntime | VercelDeprecatedRuntime | string;
  /** Max duration in seconds */
  maxDuration?: number;
  /** Memory limit in MB */
  memory?: number;
  /** Concurrency limit */
  concurrency?: number;
}

export interface VercelHeaderConfig {
  /** Path pattern */
  source: string;
  /** Headers to apply */
  headers: Array<{ key: string; value: string }>;
}

export interface VercelRedirectConfig {
  /** Source pattern */
  source: string;
  /** Destination URL */
  destination: string;
  /** HTTP status code */
  permanent?: boolean;
  /** Whether to preserve query params */
  has?: Array<{ type: string; key: string; value?: string }>;
}

export interface VercelRewriteConfig {
  /** Source pattern */
  source: string;
  /** Destination */
  destination: string;
  /** Whether to preserve query params */
  has?: Array<{ type: string; key: string; value?: string }>;
}

export interface VercelGlobalConfig {
  /** Global Config store ID */
  id: string;
  /** Whether connected */
  connected: boolean;
  /** Keys stored in Global Config */
  keys?: string[];
}

/** @deprecated Renamed to `VercelGlobalConfig` in July 2026. */
export type VercelEdgeConfig = VercelGlobalConfig;

export interface VercelScheduleConfig {
  /** Five-field cron expression evaluated in `timezone` (defaults to UTC) */
  schedule: string;
  /** Optional IANA timezone name (defaults to UTC) */
  timezone?: string;
  /** Jitter window in minutes (1–15; Hobby always enforces 15) */
  jitter?: number;
  /** Private function target path relative to .vercel/output/functions (without .func) */
  function?: string;
  /** Optional Vercel Service name when targeting a service function */
  service?: string;
  /** Public route target (for Cron Jobs migration only; must start with `/`) */
  path?: string;
  /** HTTP method for `path` targets (defaults to `POST`) */
  requestMethod?: VercelScheduleHttpMethod;
  /** Vercel Queues topic target */
  topic?: string;
}

export interface VercelCronConfig {
  /** Cron path */
  path: string;
  /** Cron schedule (cron expression) */
  schedule: string;
}

export interface VercelConfigValidationResult {
  /** Overall validity */
  valid: boolean;
  /** Vercel-specific errors */
  errors: string[];
  /** Warnings (non-blocking) */
  warnings: string[];
  /** Recommendations */
  recommendations: string[];
  /** Risk score 0-100 */
  riskScore: number;
}

export interface VercelValidationResult {
  valid: boolean;
  vercelConfigValid: boolean;
  vercelErrors: string[];
  vercelWarnings: string[];
  vercelRecommendations: string[];
  riskScore: number;
}

export interface VercelAppManifest extends Record<string, unknown> {
  /** Vercel-specific configuration */
  vercel?: VercelConfig;
}

function isFiveFieldCron(expression: string): boolean {
  const parts = expression.trim().split(/\s+/);
  return parts.length === 5 && parts.every((part) => part.length > 0);
}

/**
 * Vercel Validator — Validates Next.js app configuration for Vercel deployment
 */
export class VercelValidator {
  /**
   * Validates Vercel configuration for deployment readiness
   */
  public validateVercelConfig(config: VercelConfig): VercelConfigValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];
    const recommendations: string[] = [];
    let riskScore = 0;

    // 1. vercel.json / vercel.ts presence
    if (!config.hasVercelJson) {
      warnings.push('No vercel.json found — using framework defaults');
      recommendations.push('Add vercel.json or vercel.ts for explicit configuration control');
      riskScore += 5;
    }

    // 2. Framework detection
    if (!config.framework) {
      warnings.push('Framework not explicitly set — relying on auto-detection');
      recommendations.push('Set framework explicitly in vercel.json');
      riskScore += 5;
    }

    // 3. Build configuration
    if (!config.buildCommand) {
      warnings.push('No build command specified — using framework default');
      riskScore += 5;
    }

    // 4. Output directory
    if (!config.outputDirectory) {
      warnings.push('No output directory specified — using framework default');
      riskScore += 3;
    }

    // 5. Function runtime validation (Fluid Compute Node.js 22/24/26)
    if (config.functions) {
      for (const fn of config.functions) {
        if (fn.runtime === 'edge') {
          warnings.push(
            `Edge function ${fn.source} uses deprecated Edge Runtime — migrate to Node.js on Fluid Compute`,
          );
          recommendations.push(
            `Migrate ${fn.source} from deprecated Edge Runtime to Node.js (nodejs22.x, nodejs24.x, or nodejs26.x) on Fluid Compute`,
          );
          riskScore += 5;

          if (fn.maxDuration && fn.maxDuration > 30) {
            warnings.push(`Edge function ${fn.source} has maxDuration > 30s (edge limit is 30s)`);
            riskScore += 10;
          }
          if (fn.memory && fn.memory > 128) {
            warnings.push(`Edge function ${fn.source} has memory > 128MB (edge limit is 128MB)`);
            riskScore += 10;
          }
        } else if (fn.runtime && DEPRECATED_NODE_RUNTIMES.has(fn.runtime)) {
          warnings.push(
            `Node.js function ${fn.source} targets deprecated runtime ${fn.runtime} — upgrade to nodejs22.x, nodejs24.x, or nodejs26.x`,
          );
          recommendations.push(
            `Upgrade ${fn.source} from ${fn.runtime} to a supported Node.js LTS runtime (nodejs22.x, nodejs24.x, or nodejs26.x)`,
          );
          riskScore += 10;

          if (fn.maxDuration && fn.maxDuration > 300) {
            warnings.push(`Node.js function ${fn.source} has maxDuration > 300s (limit is 300s)`);
            riskScore += 10;
          }
        } else if (!fn.runtime || SUPPORTED_NODE_RUNTIMES.has(fn.runtime)) {
          if (fn.maxDuration && fn.maxDuration > 300) {
            warnings.push(`Node.js function ${fn.source} has maxDuration > 300s (limit is 300s)`);
            riskScore += 10;
          }
        } else {
          warnings.push(
            `Function ${fn.source} uses unsupported runtime "${fn.runtime}" — supported Node.js runtimes are nodejs22.x, nodejs24.x, and nodejs26.x`,
          );
          riskScore += 5;
        }
      }
    }

    // 6. Headers security
    if (config.headers) {
      const requiredSecurityHeaders = [
        'X-Content-Type-Options',
        'X-Frame-Options',
        'Referrer-Policy',
        'Permissions-Policy',
        'Strict-Transport-Security',
        'Content-Security-Policy',
      ];

      for (const headerConfig of config.headers) {
        const headerKeys = headerConfig.headers.map((h) => h.key);
        for (const required of requiredSecurityHeaders) {
          if (!headerKeys.includes(required)) {
            warnings.push(`Missing security header ${required} for ${headerConfig.source}`);
            riskScore += 5;
          }
        }
      }
    } else {
      warnings.push('No custom headers configured — missing security headers');
      recommendations.push('Add security headers in vercel.json');
      riskScore += 10;
    }

    // 7. Redirects validation
    if (config.redirects) {
      for (const redirect of config.redirects) {
        if (!redirect.source || !redirect.destination) {
          errors.push('Redirect missing source or destination');
        }
        if (redirect.permanent && redirect.destination?.startsWith('http://')) {
          warnings.push('Permanent redirect to HTTP — consider HTTPS');
          riskScore += 5;
        }
      }
    }

    // 8. Global Config (with backward-compatible Edge Config support)
    const activeGlobalConfig = config.globalConfig ?? config.edgeConfig;
    const configLabel = config.globalConfig ? 'Global Config' : 'Edge Config';

    if (config.edgeConfig && !config.globalConfig) {
      recommendations.push(
        'Edge Config was renamed to Global Config — migrate to @vercel/global-config and globalConfig',
      );
    }

    if (activeGlobalConfig) {
      if (!activeGlobalConfig.connected) {
        warnings.push(`${configLabel} not connected — dynamic config unavailable`);
        riskScore += 10;
      }
      if (!activeGlobalConfig.keys || activeGlobalConfig.keys.length === 0) {
        warnings.push(`${configLabel} has no keys`);
      }
    }

    if (!activeGlobalConfig || !activeGlobalConfig.connected) {
      recommendations.push(
        'Connect Global Config (@vercel/global-config) for dynamic feature flags and routing',
      );
    }

    // 9. Vercel Schedules & legacy Cron Jobs validation
    const hasSchedules = Boolean(config.schedules && Object.keys(config.schedules).length > 0);
    const hasCrons = Boolean(config.crons && config.crons.length > 0);

    if (hasCrons && hasSchedules) {
      errors.push(
        'Both legacy crons and schedules are configured — remove crons to prevent duplicate executions',
      );
      riskScore += 20;
    }

    if (config.schedules) {
      for (const [name, schedule] of Object.entries(config.schedules)) {
        if (!SCHEDULE_NAME_PATTERN.test(name)) {
          errors.push(
            `Schedule "${name}" has invalid name (must start with alphanumeric and use only letters, digits, ".", "_", "-")`,
          );
          riskScore += 10;
        }

        if (!schedule.schedule || !isFiveFieldCron(schedule.schedule)) {
          errors.push(`Schedule "${name}" has invalid 5-field cron expression: ${schedule.schedule}`);
          riskScore += 10;
        }

        const targets = [schedule.function, schedule.path, schedule.topic].filter(Boolean);
        if (targets.length !== 1) {
          errors.push(
            `Schedule "${name}" must specify exactly one target: function, path, or topic`,
          );
          riskScore += 15;
        }

        if (schedule.path) {
          if (!schedule.path.startsWith('/')) {
            errors.push(`Schedule "${name}" path "${schedule.path}" must start with '/'`);
            riskScore += 10;
          }
          if (!schedule.requestMethod) {
            warnings.push(
              `Schedule "${name}" targets path "${schedule.path}" without explicit requestMethod (defaults to POST; set "GET" for migrated Cron Jobs)`,
            );
            riskScore += 5;
          }
        }

        if (
          schedule.jitter !== undefined &&
          (!Number.isInteger(schedule.jitter) || schedule.jitter < 1 || schedule.jitter > 15)
        ) {
          errors.push(
            `Schedule "${name}" has invalid jitter ${schedule.jitter} (must be an integer between 1 and 15)`,
          );
          riskScore += 10;
        }
      }
    }

    if (config.crons) {
      for (const cron of config.crons) {
        if (!isFiveFieldCron(cron.schedule)) {
          warnings.push(`Cron ${cron.path} has invalid schedule: ${cron.schedule}`);
          riskScore += 10;
        }
      }
      if (hasCrons) {
        recommendations.push(
          'Migrate legacy crons to Vercel Schedules (schedules) and remove crons in the same commit',
        );
      }
    }

    // 10. Environment variables
    if (config.envVars && config.envVars.length === 0) {
      warnings.push('No environment variables configured');
    }

    // 11. Secrets
    if (config.secrets && config.secrets.length === 0) {
      warnings.push('No secrets configured — sensitive values should use Vercel Secrets');
    }

    const valid = errors.length === 0 && config.hasVercelJson;
    const riskScoreClamped = Math.min(100, riskScore);

    return {
      valid,
      errors,
      warnings,
      recommendations,
      riskScore: riskScoreClamped,
    };
  }

  /**
   * Validates Vercel-specific configuration in app manifest
   */
  public validateVercel(manifest: VercelAppManifest): VercelValidationResult {
    const vercelConfig = manifest.vercel;
    if (!vercelConfig) {
      return {
        valid: false,
        vercelConfigValid: false,
        vercelErrors: ['No vercel config in manifest'],
        vercelWarnings: ['Add vercel config to manifest for validation'],
        vercelRecommendations: [
          'Add vercel config with framework, buildCommand, functions, headers',
        ],
        riskScore: 20,
      };
    }

    const result = this.validateVercelConfig(vercelConfig);

    return {
      valid: result.valid && vercelConfig.hasVercelJson,
      vercelConfigValid: result.valid,
      vercelErrors: result.errors,
      vercelWarnings: result.warnings,
      vercelRecommendations: result.recommendations,
      riskScore: result.riskScore,
    };
  }
}

/**
 * Convenience function for CLI and CI validation
 */
export function validateVercelConfig(config: VercelConfig): VercelConfigValidationResult {
  const validator = new VercelValidator();
  return validator.validateVercelConfig(config);
}

/**
 * Validates Vercel config from manifest
 */
export function validateVercelManifest(manifest: VercelAppManifest): VercelValidationResult {
  const validator = new VercelValidator();
  return validator.validateVercel(manifest);
}
