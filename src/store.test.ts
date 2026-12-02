import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createMemoryCredentialStore, createMemoryDriver, FoldRepository } from '@/services/storage';
import { appService } from '@/services/app-service';
import { useApp } from '@/store';

const initial = useApp.getInitialState();

beforeEach(async () => {
  vi.stubGlobal('document', { documentElement: { dataset: {}, style: {} } });
  vi.stubGlobal('window', { setTimeout: vi.fn() });
  const repo = new FoldRepository({
    driver: createMemoryDriver(),
    credentialStore: createMemoryCredentialStore(),
  });
  appService.setRepository(repo);
  useApp.setState(initial, true);
  await useApp.getState().init();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Unified Web-First AppStore', () => {
  it('boots cleanly into onboarding on an empty database and persists theme changes', async () => {
    expect(useApp.getState().ready).toBe(true);
    expect(useApp.getState().fatalError).toBeNull();
    expect(useApp.getState().view).toEqual({ name: 'onboarding' });
    expect(useApp.getState().theme).toBe('paper');

    await useApp.getState().setTheme('ink');
    expect(useApp.getState().theme).toBe('ink');
    expect(document.documentElement.dataset.theme).toBe('ink');

    // Re-init reads persisted theme from repository
    useApp.setState(initial, true);
    await useApp.getState().init();
    expect(useApp.getState().theme).toBe('ink');
  });

  it('tracks navigation history cleanly across views and returns via goBack', () => {
    const { navigate, goBack } = useApp.getState();
    navigate({ name: 'today' });
    navigate({ name: 'session', sessionId: 'ses_1', layout: 'panorama' });
    navigate({ name: 'settings', section: 'model' });
    navigate({ name: 'settings', section: 'theme' });
    goBack();

    expect(useApp.getState().view).toEqual({
      name: 'session',
      sessionId: 'ses_1',
      layout: 'panorama',
    });
  });

  it('signals repeated review-tab navigation without duplicating history or signaling an explicit attempt', () => {
    const { navigate } = useApp.getState();
    expect(useApp.getState().reviewNavTick).toBe(0);
    navigate({ name: 'review' });
    expect(useApp.getState().reviewNavTick).toBe(1);
    const history = useApp.getState().history;
    navigate({ name: 'review' });
    expect(useApp.getState().reviewNavTick).toBe(2);
    expect(useApp.getState().history).toEqual(history);
    navigate({ name: 'review', attemptId: 'attempt_1' });
    navigate({ name: 'today' });
    expect(useApp.getState().reviewNavTick).toBe(2);
  });

  it('marks workspace onboarded and updates study settings', async () => {
    expect(useApp.getState().bootstrap?.isFirstRun).toBe(true);
    await useApp.getState().markOnboarded();
    expect(useApp.getState().bootstrap?.isFirstRun).toBe(false);

    const saved = await useApp.getState().saveStudySettings({
      dailyNew: 15,
      dailyReview: 40,
      timezone: 'America/New_York',
    });
    expect(saved.dailyNew).toBe(15);
    expect(saved.dailyReview).toBe(40);
    expect(saved.timezone).toBe('America/New_York');
    expect(useApp.getState().settings?.dailyNew).toBe(15);
  });

  it('resolves per-send CloudConsent modal promises cleanly', async () => {
    const pending = useApp.getState().requestCloudConsent({
      id: 'req_1',
      purpose: 'chat',
      provider: 'deepseek',
      endpoint: 'https://api.deepseek.com/chat/completions',
      model: 'deepseek-chat',
      messageCount: 2,
      charCount: 42,
      payloadPreview: '测试发送预览',
      messages: [{ role: 'user', content: '测试发送预览' }],
    });
    expect(useApp.getState().cloudPreview?.endpoint).toBe(
      'https://api.deepseek.com/chat/completions',
    );
    useApp.getState().resolveCloudConsent(true);
    expect(await pending).toBe(true);
    expect(useApp.getState().cloudPreview).toBeNull();
  });
});
