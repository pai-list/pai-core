import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GiteeApiClient,
  GiteeWebhookHandler,
  WorkspaceSubscriberRegistry,
} from '../subscriber-collaboration';
import type { AgentSubscriber, GiteeUserSubscriber } from '../subscriber-collaboration';

describe('subscriber-collaboration', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('GiteeApiClient', () => {
    it('fetches subscribers with encoded owner/repo and optional access token', async () => {
      const mockSubscribers: GiteeUserSubscriber[] = [
        {
          id: 1,
          login: 'pioneer',
          name: 'Pioneer',
          avatar_url: 'https://gitee.com/avatar.png',
          html_url: 'https://gitee.com/pioneer',
          type: 'User',
          watch_at: '2026-01-01T00:00:00Z',
        },
      ];

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(JSON.stringify(mockSubscribers), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      const client = new GiteeApiClient();
      const result = await client.fetchRepoSubscribers('openharmony', 'docs', {
        page: 2,
        perPage: 5,
        accessToken: 'tok_test',
      });

      expect(result).toEqual(mockSubscribers);
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://gitee.com/api/v5/repos/openharmony/docs/subscribers?page=2&per_page=5&access_token=tok_test',
        expect.objectContaining({ method: 'GET' })
      );
    });

    it('throws on non-OK HTTP responses and non-array payloads', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response('Not Found', { status: 404 })
      );
      const client = new GiteeApiClient();
      await expect(client.fetchRepoSubscribers('owner', 'missing')).rejects.toThrow(
        'Gitee API HTTP Error [404]: Not Found'
      );

      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'unexpected' }), { status: 200 })
      );
      await expect(client.fetchRepoSubscribers('owner', 'repo')).rejects.toThrow(
        'Expected array of subscribers'
      );
    });
  });

  describe('GiteeWebhookHandler', () => {
    it('verifies webhook secrets strictly', () => {
      const handler = new GiteeWebhookHandler();
      expect(handler.verifyWebhookSecret('secret_99', 'secret_99')).toBe(true);
      expect(handler.verifyWebhookSecret('secret_99', 'wrong_secret')).toBe(false);
      expect(handler.verifyWebhookSecret('secret_99', undefined)).toBe(false);
      expect(handler.verifyWebhookSecret('', 'secret_99')).toBe(false);
    });

    it('parses Push Hook and Issue Hook payloads into WorkspaceEvents', () => {
      const handler = new GiteeWebhookHandler();
      const pushEvent = handler.parseGiteeWebhookEvent('Push Hook', {
        repository: { full_name: 'pai-list/AxiomID' },
        sender: { login: 'Moeabdelaziz007' },
      });
      expect(pushEvent.topic).toBe('repo/pai-list/AxiomID');
      expect(pushEvent.senderAgentId).toBe('Moeabdelaziz007');
      expect(pushEvent.eventType).toBe('GITEE_PUSH');

      const issueEvent = handler.parseGiteeWebhookEvent('Issue Hook', {});
      expect(issueEvent.topic).toBe('repo/unknown/repo');
      expect(issueEvent.senderAgentId).toBe('gitee-webhook');
      expect(issueEvent.eventType).toBe('GITEE_ISSUE');
    });
  });

  describe('WorkspaceSubscriberRegistry', () => {
    it('subscribes, broadcasts (including wildcard), handles subscriber errors, and unsubscribes', async () => {
      const registry = new WorkspaceSubscriberRegistry();
      const sub1: AgentSubscriber = {
        agentId: 'agent-test-runner',
        agentRole: 'TestRunnerAgent',
        subscribedTopic: 'repo/code-changes',
        notify: async () => ({
          subscriberId: 'agent-test-runner',
          status: 'ACTION_TAKEN',
          actionSummary: 'Ran unit tests',
        }),
      };
      const failingWildcard: AgentSubscriber = {
        agentId: 'agent-flaky',
        agentRole: 'WatcherAgent',
        subscribedTopic: '*',
        notify: async () => {
          throw new Error('boom');
        },
      };

      registry.subscribe(sub1);
      registry.subscribe(failingWildcard);

      expect(registry.getSubscribers('repo/code-changes')).toEqual([
        {
          agentId: 'agent-test-runner',
          agentRole: 'TestRunnerAgent',
          subscribedTopic: 'repo/code-changes',
        },
      ]);

      const responses = await registry.broadcast({
        eventId: 'evt_1',
        topic: 'repo/code-changes',
        senderAgentId: 'DeveloperAgent',
        eventType: 'FILE_MUTATED',
        payload: { file: 'packages/sdk/src/subscriber-collaboration.ts' },
        timestamp: Date.now(),
      });

      expect(responses).toEqual([
        {
          subscriberId: 'agent-test-runner',
          status: 'ACTION_TAKEN',
          actionSummary: 'Ran unit tests',
        },
        {
          subscriberId: 'agent-flaky',
          status: 'IGNORED',
          actionSummary: 'Error: boom',
        },
      ]);

      registry.unsubscribe('repo/code-changes', 'agent-test-runner');
      expect(registry.getSubscribers('repo/code-changes')).toEqual([]);
    });
  });
});
