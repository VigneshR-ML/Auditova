// AudioWorklet processor: batches raw mono microphone samples and posts them to
// the main thread. Resampling to 16 kHz and voice-activity chunking happen in
// src/lib/stt/audio.ts so they stay pure and unit-testable.

class AuditovaPcmCapture extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.chunkSize = Math.max(128, Math.floor(opts.chunkSize || 4096));
    this.buffer = new Float32Array(this.chunkSize);
    this.filled = 0;
    this.stopped = false;
    this.port.onmessage = (event) => {
      if (event.data && event.data.type === 'stop') {
        this.flush();
        this.stopped = true;
      }
    };
  }

  flush() {
    if (this.filled > 0) {
      const out = this.buffer.slice(0, this.filled);
      this.port.postMessage({ type: 'pcm', samples: out, sampleRate }, [out.buffer]);
      this.filled = 0;
    }
  }

  process(inputs) {
    if (this.stopped) return false;
    const input = inputs[0];
    const channel = input && input[0];
    if (channel && channel.length > 0) {
      let offset = 0;
      while (offset < channel.length) {
        const room = this.chunkSize - this.filled;
        const take = Math.min(room, channel.length - offset);
        this.buffer.set(channel.subarray(offset, offset + take), this.filled);
        this.filled += take;
        offset += take;
        if (this.filled >= this.chunkSize) {
          const out = this.buffer;
          this.port.postMessage({ type: 'pcm', samples: out, sampleRate }, [out.buffer]);
          this.buffer = new Float32Array(this.chunkSize);
          this.filled = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor('auditova-pcm-capture', AuditovaPcmCapture);
