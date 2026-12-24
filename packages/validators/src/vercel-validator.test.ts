/**
 * Vercel Validator Tests
 *
 * Tests the Vercel deployment configuration validation logic, including
 * Fluid Compute Node.js 22/24/26 runtimes, Global Config, Vercel Schedules,
 * and deprecation checks for Node.js 18/20, Edge Runtime, Edge Config, and Cron Jobs.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import {
  VercelValidator,
  validateVercelConfig,
  validateVercelManifest,
  type VercelConfig,
} from './vercel-validator';

describe('VercelValidator', () => {
  let validator: VercelValidator;

  beforeEach(() => {
    validator = new VercelValidator();
  });

  describe('Valid Vercel Config', () => {
    it('should pass validation for a modern complete config (Node 22/24/26, Global Config, Schedules)', () => {
      const config: VercelConfig = {
        hasVercelJson: true,
        framework: 'nextjs',
        buildCommand: 'npm run build',
        outputDirectory: '.next',
        devCommand: 'npm run dev',
        installCommand: 'npm install',
        regions: ['iad1'],
        functions: [
          { source: 'api/sync/**', runtime: 'nodejs22.x', maxDuration: 60 },
          { source: 'api/agents/**', runtime: 'nodejs24.x', maxDuration: 120 },
          { source: 'api/heavy/**', runtime: 'nodejs26.x', maxDuration: 300 },
        ],
        headers: [
          {
            source: '/(.*)',
            headers: [
              { key: 'X-Content-Type-Options', value: 'nosniff' },
              { key: 'X-Frame-Options', value: 'DENY' },
              { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
              { key: 'Permissions-Policy', value: 'camera=(), microphone=()' },
              {
                key: 'Strict-Transport-Security',
                value: 'max-age=63072000; includeSubDomains; preload',
              },
              { key: 'Content-Security-Policy', value: "default-src 'self'" },
            ],
          },
        ],
        redirects: [{ source: '/old', destination: '/new', permanent: true }],
        rewrites: [{ source: '/api/v1/:path*', destination: '/api/v2/:path*' }],
        globalConfig: { id: 'gc_123', connected: true, keys: ['feature-flag'] },
        schedules: {
          'daily-sync': {
            schedule: '0 0 * * *',
            path: '/api/sync',
            requestMethod: 'GET',
          },
          'nightly-cleanup': {
            schedule: '0 3 * * *',
            function: 'api/cleanup',
          },
        },
        envVars: ['NODE_ENV', 'API_URL'],
        secrets: ['API_KEY'],
      };

      const result = validator.validateVercelConfig(config);

      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
      expect(result.warnings).toHaveLength(0);
      expect(result.riskScore).toBe(0);
    });
  });

  describe('Missing vercel.json', () => {
    it('should warn when vercel.json is missing', () => {
      const result = validateVercelConfig({ hasVercelJson: false });

      expect(result.valid).toBe(false);
      expect(result.warnings).toContain('No vercel.json found — using framework defaults');
    });
  });

  describe('Framework Detection', () => {
    it('should warn when framework is not set', () => {
      const result = validateVercelConfig({ hasVercelJson: true });

      expect(result.warnings).toContain(
        'Framework not explicitly set — relying on auto-detection',
      );
    });
  });

  describe('Function Runtime Validation', () => {
    it('should accept nodejs22.x, nodejs24.x, and nodejs26.x without deprecation warnings', () => {
      const result = validateVercelConfig({
        hasVercelJson: true,
        functions: [
          { source: 'api/a/**', runtime: 'nodejs22.x', maxDuration: 60 },
          { source: 'api/b/**', runtime: 'nodejs24.x', maxDuration: 60 },
          { source: 'api/c/**', runtime: 'nodejs26.x', maxDuration: 300 },
        ],
      });

      expect(result.warnings.some((w) => w.includes('deprecated'))).toBe(false);
      expect(result.recommendations.some((r) => r.includes('Edge Runtime'))).toBe(false);
    });

    it('should warn when Node.js function exceeds 300s maxDuration', () => {
      const result = validateVercelConfig({
        hasVercelJson: true,
        functions: [{ source: 'api/heavy/**', runtime: 'nodejs22.x', maxDuration: 400 }],
      });

      expect(result.warnings.some((w) => w.includes('maxDuration > 300s'))).toBe(true);
    });

    it('should warn when targeting deprecated nodejs18.x or nodejs20.x runtimes', () => {
      const result = validateVercelConfig({
        hasVercelJson: true,
        functions: [
          { source: 'api/legacy18/**', runtime: 'nodejs18.x' },
          { source: 'api/legacy20/**', runtime: 'nodejs20.x', maxDuration: 400 },
        ],
      });

      expect(result.warnings.some((w) => w.includes('deprecated runtime nodejs18.x'))).toBe(true);
      expect(result.warnings.some((w) => w.includes('deprecated runtime nodejs20.x'))).toBe(true);
      expect(result.warnings.some((w) => w.includes('maxDuration > 300s'))).toBe(true);
      expect(
        result.recommendations.some((r) => r.includes('nodejs22.x, nodejs24.x, or nodejs26.x')),
      ).toBe(true);
    });

    it('should warn on deprecated Edge Runtime and enforce edge duration/memory limits', () => {
      const result = validateVercelConfig({
        hasVercelJson: true,
        functions: [{ source: 'api/**', runtime: 'edge', maxDuration: 60, memory: 256 }],
      });

      expect(result.warnings.some((w) => w.includes('deprecated Edge Runtime'))).toBe(true);
      expect(result.warnings.some((w) => w.includes('maxDuration > 30s'))).toBe(true);
      expect(result.warnings.some((w) => w.includes('memory > 128MB'))).toBe(true);
      expect(result.recommendations.some((r) => r.includes('Fluid Compute'))).toBe(true);
      expect(result.riskScore).toBeGreaterThanOrEqual(25);
    });
  });

  describe('Security Headers', () => {
    it('should warn when security headers are missing', () => {
      const result = validateVercelConfig({
        hasVercelJson: true,
        headers: [{ source: '/(.*)', headers: [{ key: 'X-Custom-Header', value: 'test' }] }],
      });

      expect(result.warnings.some((w) => w.includes('X-Content-Type-Options'))).toBe(true);
      expect(result.warnings.some((w) => w.includes('X-Frame-Options'))).toBe(true);
      expect(result.warnings.some((w) => w.includes('Strict-Transport-Security'))).toBe(true);
      expect(result.warnings.some((w) => w.includes('Content-Security-Policy'))).toBe(true);
    });

    it('should pass when all security headers present', () => {
      const result = validateVercelConfig({
        hasVercelJson: true,
        headers: [
          {
            source: '/(.*)',
            headers: [
              { key: 'X-Content-Type-Options', value: 'nosniff' },
              { key: 'X-Frame-Options', value: 'DENY' },
              { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
              { key: 'Permissions-Policy', value: 'camera=(), microphone=()' },
              {
                key: 'Strict-Transport-Security',
                value: 'max-age=63072000; includeSubDomains; preload',
              },
              { key: 'Content-Security-Policy', value: "default-src 'self'" },
            ],
          },
        ],
      });

      expect(result.warnings.filter((w) => w.includes('security header')).length).toBe(0);
    });
  });

  describe('Redirects', () => {
    it('should error when redirect missing source or destination', () => {
      const result = validateVercelConfig({
        hasVercelJson: true,
        redirects: [{ source: '/old', destination: '' }],
      });

      expect(result.errors).toContain('Redirect missing source or destination');
    });

    it('should warn when permanent redirect uses HTTP', () => {
      const result = validateVercelConfig({
        hasVercelJson: true,
        redirects: [{ source: '/old', destination: 'http://example.com', permanent: true }],
      });

      expect(result.warnings.some((w) => w.includes('Permanent redirect to HTTP'))).toBe(true);
    });
  });

  describe('Global Config & Legacy Edge Config', () => {
    it('should warn when Global Config is not connected', () => {
      const result = validateVercelConfig({
        hasVercelJson: true,
        globalConfig: { id: 'gc_123', connected: false, keys: ['feature-flag'] },
      });

      expect(result.warnings.some((w) => w.includes('Global Config not connected'))).toBe(true);
      expect(result.riskScore).toBeGreaterThanOrEqual(10);
    });

    it('should warn when Global Config has no keys', () => {
      const result = validateVercelConfig({
        hasVercelJson: true,
        globalConfig: { id: 'gc_123', connected: true, keys: [] },
      });

      expect(result.warnings.some((w) => w.includes('Global Config has no keys'))).toBe(true);
    });

    it('should support legacy edgeConfig and recommend migrating to Global Config', () => {
      const result = validateVercelConfig({
        hasVercelJson: true,
        edgeConfig: { id: 'ec_123', connected: false, keys: [] },
      });

      expect(result.warnings.some((w) => w.includes('Edge Config not connected'))).toBe(true);
      expect(result.warnings.some((w) => w.includes('Edge Config has no keys'))).toBe(true);
      expect(result.recommendations.some((r) => r.includes('@vercel/global-config'))).toBe(true);
    });
  });

  describe('Vercel Schedules & Legacy Cron Jobs', () => {
    it('should validate function, path, and topic schedules cleanly', () => {
      const result = validateVercelConfig({
        hasVercelJson: true,
        schedules: {
          'daily-sync': { schedule: '0 0 * * *', path: '/api/sync', requestMethod: 'GET' },
          'cleanup-fn': { schedule: '0 3 * * *', function: 'api/cleanup', jitter: 15 },
          'queue-digest': { schedule: '*/15 * * * *', topic: 'digests', timezone: 'UTC' },
        },
      });

      expect(result.errors).toHaveLength(0);
      expect(result.valid).toBe(true);
    });

    it('should error when schedule specifies zero or multiple targets', () => {
      const result = validateVercelConfig({
        hasVercelJson: true,
        schedules: {
          'missing-target': { schedule: '0 0 * * *' },
          'dual-target': { schedule: '0 0 * * *', path: '/api/a', function: 'api/a' },
        },
      });

      expect(result.valid).toBe(false);
      expect(result.errors.filter((e) => e.includes('exactly one target'))).toHaveLength(2);
    });

    it('should error on invalid schedule cron, path without slash, invalid jitter, and invalid name', () => {
      const result = validateVercelConfig({
        hasVercelJson: true,
        schedules: {
          '-bad-name': { schedule: 'invalid', path: 'api/no-slash', jitter: 30 },
        },
      });

      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes('invalid name'))).toBe(true);
      expect(result.errors.some((e) => e.includes('invalid 5-field cron'))).toBe(true);
      expect(result.errors.some((e) => e.includes("must start with '/'"))).toBe(true);
      expect(result.errors.some((e) => e.includes('invalid jitter'))).toBe(true);
    });

    it('should warn when path schedule omits requestMethod (defaults to POST)', () => {
      const result = validateVercelConfig({
        hasVercelJson: true,
        schedules: {
          'daily-sync': { schedule: '0 0 * * *', path: '/api/sync' },
        },
      });

      expect(result.warnings.some((w) => w.includes('without explicit requestMethod'))).toBe(true);
    });

    it('should error when both crons and schedules are configured simultaneously', () => {
      const result = validateVercelConfig({
        hasVercelJson: true,
        crons: [{ path: '/api/sync', schedule: '0 0 * * *' }],
        schedules: {
          'daily-sync': { schedule: '0 0 * * *', path: '/api/sync', requestMethod: 'GET' },
        },
      });

      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes('prevent duplicate executions'))).toBe(true);
    });

    it('should warn when legacy cron schedule is invalid and recommend migrating to schedules', () => {
      const result = validateVercelConfig({
        hasVercelJson: true,
        crons: [{ path: '/api/cron', schedule: 'invalid' }],
      });

      expect(result.warnings.some((w) => w.includes('invalid schedule'))).toBe(true);
      expect(result.recommendations.some((r) => r.includes('Vercel Schedules'))).toBe(true);
      expect(result.riskScore).toBeGreaterThanOrEqual(10);
    });
  });

  describe('Environment & Secrets', () => {
    it('should warn when no environment variables', () => {
      const result = validateVercelConfig({ hasVercelJson: true, envVars: [] });
      expect(result.warnings.some((w) => w.includes('No environment variables'))).toBe(true);
    });

    it('should warn when no secrets', () => {
      const result = validateVercelConfig({ hasVercelJson: true, secrets: [] });
      expect(result.warnings.some((w) => w.includes('No secrets configured'))).toBe(true);
    });
  });

  describe('Full Manifest Validation', () => {
    it('should validate full manifest with vercel config', () => {
      const manifest = {
        manifestVersion: '0.1',
        app: {
          appId: 'app_test',
          name: 'Test',
          version: '1.0.0',
          description: 'Test',
          developerDid: 'did:axiom:dev',
        },
        permissions: [{ scope: 'memory:read', reason: 'Read' }],
        capabilities: [],
        sandboxed: true,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        vercel: {
          hasVercelJson: true,
          framework: 'nextjs',
          buildCommand: 'npm run build',
          outputDirectory: '.next',
          functions: [{ source: 'api/**', runtime: 'nodejs22.x' }],
          headers: [
            {
              source: '/(.*)',
              headers: [
                { key: 'X-Content-Type-Options', value: 'nosniff' },
                { key: 'X-Frame-Options', value: 'DENY' },
                {
                  key: 'Strict-Transport-Security',
                  value: 'max-age=63072000; includeSubDomains; preload',
                },
              ],
            },
          ],
          globalConfig: { id: 'gc_123', connected: true, keys: ['feature-flag'] },
        },
      };

      const result = validateVercelManifest(manifest);

      expect(result.valid).toBe(true);
      expect(result.vercelConfigValid).toBe(true);
    });
  });
});
