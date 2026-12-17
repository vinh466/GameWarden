import { Box, Button, Group, Stack, Text, TextInput } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

import { client } from '../api/client.ts';
import { queryKeys } from '../api/queryKeys.ts';
import { errorText, useT } from '../i18n/index.ts';
import {
  CONSOLE_INPUT_MAX_LENGTH,
  appendConsoleLine,
  canSendConsoleInput,
  clearConsoleState,
  createConsoleState,
  isSendableConsoleLine,
  resetConsoleState,
  sanitizeConsoleInput,
  startConsoleStream,
  type ConsoleState,
} from '../lib/console.ts';
import type { InstanceState } from '../lib/actions.ts';
import { useToaster } from './Toaster.tsx';

export interface ConsoleProps {
  instanceId: string;
  state: InstanceState;
  stdin: boolean;
}

export function Console({ instanceId, state, stdin }: ConsoleProps) {
  const t = useT();
  const queryClient = useQueryClient();
  const { showToast } = useToaster();
  const [ring, setRing] = useState<ConsoleState>(createConsoleState);
  const [input, setInput] = useState('');
  const [follow, setFollow] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(
    () =>
      startConsoleStream(instanceId, {
        onClear: () => setRing(clearConsoleState()),
        onReset: () => setRing(resetConsoleState()),
        onLine: (line) => setRing((current) => appendConsoleLine(current, line)),
        onGone: () => {
          void queryClient.invalidateQueries({ queryKey: queryKeys.instances });
          void queryClient.invalidateQueries({ queryKey: queryKeys.instance(instanceId) });
        },
      }),
    [instanceId, queryClient],
  );

  useEffect(() => {
    if (!follow) return;
    const element = scrollRef.current;
    if (element !== null) element.scrollTop = element.scrollHeight;
  }, [ring.lines, follow]);

  const handleScroll = () => {
    const element = scrollRef.current;
    if (element === null) return;
    const atBottom = element.scrollHeight - element.scrollTop - element.clientHeight <= 32;
    setFollow(atBottom);
  };

  const jumpToLatest = () => {
    setFollow(true);
    const element = scrollRef.current;
    if (element !== null) element.scrollTop = element.scrollHeight;
  };

  const sendMutation = useMutation({
    mutationFn: async (line: string) => {
      await client.POST('/api/v1/instances/{id}/console', {
        params: { path: { id: instanceId } },
        body: { line },
      });
    },
    gcTime: 0,
    onSuccess: () => setInput(''),
    onError: (error) => {
      showToast({ title: t('console.sendFailed'), message: errorText(t, error), color: 'red' });
    },
    onSettled: () => inputRef.current?.focus(),
  });

  const inputEnabled = canSendConsoleInput(state, stdin);

  const submit = () => {
    if (!inputEnabled || sendMutation.isPending) return;
    if (!isSendableConsoleLine(input)) return;
    sendMutation.mutate(input);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    submit();
  };

  return (
    <Stack gap="sm">
      <Box
        ref={scrollRef}
        onScroll={handleScroll}
        role="log"
        aria-live="off"
        aria-label={t('console.tab')}
        style={{
          height: 'min(60vh, 480px)',
          overflowY: 'auto',
          padding: 'var(--mantine-spacing-sm)',
          border: '1px solid var(--mantine-color-default-border)',
          borderRadius: 'var(--mantine-radius-sm)',
          backgroundColor: 'var(--mantine-color-body)',
          fontFamily: 'var(--mantine-font-family-monospace)',
          fontSize: 'var(--mantine-font-size-sm)',
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
        }}
      >
        {ring.lines.length === 0 ? (
          <Text c="dimmed" size="sm">
            {t('console.empty')}
          </Text>
        ) : (
          ring.lines.map((line) => (
            <div
              key={line.id}
              style={{
                color:
                  line.stream === 'stderr'
                    ? 'light-dark(var(--mantine-color-red-8), var(--mantine-color-red-4))'
                    : undefined,
              }}
            >
              {line.text}
            </div>
          ))
        )}
      </Box>

      {follow ? null : (
        <Group justify="flex-end">
          <Button variant="light" size="compact-sm" onClick={jumpToLatest}>
            {t('console.jumpLatest')}
          </Button>
        </Group>
      )}

      {stdin ? (
        <Stack gap={4}>
          <Group align="flex-end" gap="xs" wrap="nowrap">
            <TextInput
              ref={inputRef}
              style={{ flex: 1 }}
              label={t('console.inputLabel')}
              placeholder={t('console.inputPlaceholder')}
              value={input}
              maxLength={CONSOLE_INPUT_MAX_LENGTH}
              disabled={!inputEnabled}
              readOnly={sendMutation.isPending}
              onChange={(event) => setInput(sanitizeConsoleInput(event.currentTarget.value))}
              onKeyDown={handleKeyDown}
            />
            <Button
              variant="default"
              disabled={!inputEnabled || !isSendableConsoleLine(input) || sendMutation.isPending}
              loading={sendMutation.isPending}
              onClick={submit}
            >
              {t('console.send')}
            </Button>
          </Group>
          {inputEnabled ? null : (
            <Text size="xs" c="dimmed">
              {t('console.inputDisabled')}
            </Text>
          )}
        </Stack>
      ) : null}
    </Stack>
  );
}
