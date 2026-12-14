import { Telemetry } from '@macro-inc/observability';
import type { CallRecord } from '@service-call/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('@core/util/platformFetch', () => ({ platformFetch: mocks.fetch }));
// Filename extension parsing doesn't use the app's block registry.
vi.mock('@core/constant/allBlocks', () => ({ fileTypeToBlockName: vi.fn() }));
vi.mock('@core/util/webOrigin', () => ({
  getWebOrigin: () => 'https://workspace.example.test',
}));

import { callRecordingDownloadSource } from './recording-download';

const record = (recordingUrl?: string): CallRecord => ({
  callId: 'call-1',
  discussion: { kind: 'call_chat', call_id: 'call-1' },
  createdBy: 'macro|owner@macro.com',
  guests: [],
  isActive: false,
  participants: [],
  shareWithTeam: false,
  recordingEnabled: true,
  recordingParts: [],
  startedAt: '2026-10-27T10:00:00Z',
  transcript: [],
  recordingUrl,
});

const loadOptions = () => ({
  signal: new AbortController().signal,
  onProgress: vi.fn(),
  span: Telemetry.span('test.call_recording_download'),
});

beforeEach(() => vi.clearAllMocks());

describe('call recording download', () => {
  it('is unavailable until the call has a recording', () => {
    expect(callRecordingDownloadSource(record(), 'Weekly sync')).toBe(
      undefined
    );
  });

  it('uses the audio type for a private recording without a URL extension', async () => {
    mocks.fetch.mockResolvedValue(
      new Response('audio', { headers: { 'Content-Type': 'audio/mpeg' } })
    );
    const source = callRecordingDownloadSource(
      record('/dss/call/record/call-1/recording?part=1'),
      'Weekly sync'
    );
    const result = await source?.load(loadOptions());
    expect(result?._unsafeUnwrap().name).toBe('Weekly sync.mp3');
  });

  it.each([
    'https://recordings.example/calls/call-1/1730000000.mp4?sig=a.b',
    '/dss/call/record/call-1/recording',
  ])('downloads %s as an MP4 named after the call', async (url) => {
    mocks.fetch.mockResolvedValue(
      new Response('video', { headers: { 'Content-Type': 'video/mp4' } })
    );
    const source = callRecordingDownloadSource(record(url), 'Weekly sync');

    const result = await source?.load(loadOptions());

    expect(mocks.fetch).toHaveBeenCalledWith(
      url,
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
    expect(result?._unsafeUnwrap().name).toBe('Weekly sync.mp4');
    expect(result?._unsafeUnwrap().blob.size).toBe(5);
  });
});
