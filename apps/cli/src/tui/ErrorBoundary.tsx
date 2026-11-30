import { Box, Text } from 'ink';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { log } from '../diagnostics.js';

/** Logs render errors and shows them instead of letting the UI vanish silently. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error?: Error }> {
  override state: { error?: Error } = {};

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    log(
      `render error: ${error.stack ?? error.message}\ncomponent stack:${info.componentStack ?? ''}`,
    );
  }

  override render(): ReactNode {
    if (this.state.error) {
      return (
        <Box flexDirection="column">
          <Text color="red">nexcode hit an internal error: {this.state.error.message}</Text>
          <Text dimColor>
            Details were written to the cli.log file in your .nexcode/logs folder. Press Ctrl+C to
            quit.
          </Text>
        </Box>
      );
    }
    return this.props.children;
  }
}
