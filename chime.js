/* The alert sound, made in code (no binary in the repo): two soft rising bell notes as a 16-bit mono WAV. */
const RATE = 44100, LENGTH = 1.1;
const NOTES = [[987.77, 0], [1318.51, 0.13]]; // [Hz (B5, E6), start in seconds]
const PARTIALS = [[1, 1, 3.5], [2, 0.22, 6], [3.01, 0.07, 9]]; // [harmonic, level, decay per second]

export function chime() {
  const wave = new Float64Array(Math.round(RATE * LENGTH));
  for (const [hz, at] of NOTES) {
    for (let i = Math.round(at * RATE); i < wave.length; i++) {
      const t = i / RATE - at, attack = Math.min(1, t / 0.006), release = Math.min(1, (wave.length - i) / (RATE * 0.08));
      for (const [h, level, decay] of PARTIALS) wave[i] += attack * release * level * Math.exp(-decay * t) * Math.sin(2 * Math.PI * hz * h * t);
    }
  }
  const peak = wave.reduce((m, v) => Math.max(m, Math.abs(v)), 0), size = wave.length * 2, b = Buffer.alloc(44 + size);
  b.write('RIFF'); b.writeUInt32LE(36 + size, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(RATE, 24);
  b.writeUInt32LE(RATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(size, 40);
  wave.forEach((v, i) => b.writeInt16LE(Math.round((v / peak) * 0.85 * 32767), 44 + i * 2));
  return b;
}
