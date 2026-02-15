import { describe, expect, test, vi } from 'vitest';
import { submitPrompt, __test__ as promptComposer } from '../../src/browser/actions/promptComposer.js';
import { BrowserAutomationError } from '../../src/oracle/errors.js';

describe('promptComposer', () => {
  test('does not treat cleared composer + stop button as committed without a new turn', async () => {
    vi.useFakeTimers();
    try {
      const runtime = {
        evaluate: vi
          .fn()
          // Baseline read (turn count)
          .mockResolvedValueOnce({ result: { value: 10 } })
          // Polls (repeat)
          .mockResolvedValue({
            result: {
              value: {
                baseline: 10,
                turnsCount: 10,
                lastUserMatched: false,
                hasNewTurn: false,
                stopVisible: true,
                assistantVisible: false,
                composerCleared: true,
                inConversation: false,
              },
            },
          }),
      } as unknown as { evaluate: (args: { expression: string; returnByValue?: boolean }) => Promise<unknown> };

      const promise = promptComposer.verifyPromptCommitted(runtime as never, 'hello', 150);
      // Attach the rejection handler before timers advance to avoid unhandled-rejection warnings.
      const assertion = expect(promise).rejects.toThrow(/prompt did not appear/i);
      await vi.advanceTimersByTimeAsync(250);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  test('does not allow prompt match when baseline is unknown without stop-button confirmation', async () => {
    const runtime = {
      evaluate: vi
        .fn()
        // Baseline read fails
        .mockRejectedValueOnce(new Error('turn read failed'))
        // Polls show stale prompt match, but no stop-button confirmation.
        .mockResolvedValue({
          result: {
            value: {
              baseline: -1,
              turnsCount: 1,
              lastUserMatched: true,
              hasNewTurn: false,
              stopVisible: false,
              assistantVisible: true,
              composerCleared: true,
              inConversation: true,
            },
          },
        }),
    } as unknown as { evaluate: (args: { expression: string; returnByValue?: boolean }) => Promise<unknown> };

    await expect(promptComposer.verifyPromptCommitted(runtime as never, 'hello', 150)).rejects.toThrow(/prompt did not appear/i);
  });

  test('allows strict fallback when baseline is unknown but stop button confirms send', async () => {
    const runtime = {
      evaluate: vi
        .fn()
        // Baseline read fails
        .mockRejectedValueOnce(new Error('turn read failed'))
        // First poll shows a matching user turn with send confirmation.
        .mockResolvedValueOnce({
          result: {
            value: {
              baseline: -1,
              turnsCount: 1,
              lastUserMatched: true,
              promptMatched: true,
              hasNewTurn: false,
              stopVisible: true,
              assistantVisible: true,
              composerCleared: true,
              inConversation: true,
            },
          },
        }),
    } as unknown as { evaluate: (args: { expression: string; returnByValue?: boolean }) => Promise<unknown> };

    await expect(promptComposer.verifyPromptCommitted(runtime as never, 'hello', 150)).resolves.toBe(1);
  });

  test('fails when prompt lands only in hidden fallback textarea', async () => {
    const evaluate = vi
      .fn()
      // waitForDomReady
      .mockResolvedValueOnce({ result: { value: { ready: true, composer: true, hasVisibleInput: true, fileInput: false } } })
      // focus textarea
      .mockResolvedValueOnce({ result: { value: { focused: true } } })
      // pre-fallback verification (insertText miss)
      .mockResolvedValueOnce({ result: { value: { editorText: '', fallbackValue: '', activeValue: '' } } })
      // fallback injection script
      .mockResolvedValueOnce({ result: { value: null } })
      // post-fallback verification: only hidden fallback has text
      .mockResolvedValueOnce({ result: { value: { editorText: '', fallbackValue: 'hello', activeValue: '' } } });

    const runtime = { evaluate } as unknown as { evaluate: (args: unknown) => Promise<unknown> };
    const input = {
      insertText: vi.fn().mockResolvedValue(undefined),
      dispatchKeyEvent: vi.fn().mockResolvedValue(undefined),
    };

    await expect(
      submitPrompt(
        {
          runtime: runtime as never,
          input: input as never,
        },
        'hello',
        vi.fn() as never,
      ),
    ).rejects.toBeInstanceOf(BrowserAutomationError);
    expect(input.dispatchKeyEvent).not.toHaveBeenCalled();
  });
});
