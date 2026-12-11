/* Phone notifications through Termux:API, with sound.
   From Android 8 the notification channel decides whether there is sound, so alerts get a channel of their own
   instead of the shared default one. termux-notification drops a message sent to a channel that does not exist,
   so the channel is (re)created first, and if that fails the alert is sent without it. */
import { spawn } from 'node:child_process';

export const CHANNEL = 'fx-alerts';

export function createNotifier({ run = spawn, timeout = 5000 } = {}) {
  const start = (cmd, args, done = () => {}) => {
    const p = run(cmd, args, { stdio: 'ignore', timeout });
    p.on('error', () => {}); // not on Termux
    p.on('close', done);
  };
  const channel = (done) => start('termux-notification-channel', [CHANNEL, 'FX-alerts'], done);
  return {
    channel: () => channel(), // at startup, so it shows in Android's settings before the first alert
    send(text) {
      channel((code) => start('termux-notification', [
        '--title', 'Price alert', '--content', text, '--sound', '--priority', 'high', '--vibrate', '300,200,300',
        ...(code === 0 ? ['--channel', CHANNEL] : []),
      ]));
    },
  };
}
