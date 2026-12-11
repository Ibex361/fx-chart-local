/* Phone notifications through Termux:API, with sound.
   From Android 8 the notification channel decides how a notification sounds, so alerts get a channel of their own.
   termux-notification drops a message sent to a channel that does not exist, so the channel is created once at
   startup (never one extra Termux:API call per alert), and if that failed alerts are sent without it. */
import { spawn } from 'node:child_process';

export const CHANNEL = 'fx-alerts';

export function createNotifier({ run = spawn, timeout = 5000 } = {}) {
  const start = (cmd, args, done = () => {}) => {
    const p = run(cmd, args, { stdio: 'ignore', timeout });
    p.on('error', () => {}); // not on Termux
    p.on('close', done);
  };
  const ready = new Promise((done) => start('termux-notification-channel', [CHANNEL, 'FX-alerts'], done));
  return {
    /* done(ms): how long the phone took to accept the notification */
    send(text, done = () => {}) {
      ready.then((code) => {
        const t = Date.now();
        start('termux-notification', [
          '--title', 'Price alert', '--content', text, '--sound', '--priority', 'high', '--vibrate', '300,200,300',
          ...(code === 0 ? ['--channel', CHANNEL] : []),
        ], () => done(Date.now() - t));
      });
    },
  };
}
