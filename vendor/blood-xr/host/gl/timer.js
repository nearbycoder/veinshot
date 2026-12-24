// GPU time for the whole pass. Results arrive a few frames late, and a query costs a little on a
// tiled GPU, so only one frame in eight is timed.
const EVERY = 8;

export class GpuTimer {
  constructor(gl) {
    this.gl = gl;
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    this.query = this.ext ? gl.createQuery() : null;
    this.frame = 0;
    this.running = false;
    this.pending = false;
    this.ms = 0;
  }

  begin() {
    if (!this.query) return;
    if (this.pending) this.#read();
    this.running = !this.pending && this.frame++ % EVERY === 0;
    if (this.running) this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, this.query);
  }

  end() {
    if (!this.running) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.running = false;
    this.pending = true;
  }

  #read() {
    const { gl } = this;
    if (!gl.getQueryParameter(this.query, gl.QUERY_RESULT_AVAILABLE)) return;
    this.pending = false;
    // The clock was disturbed, by a change of GPU frequency for example.
    if (gl.getParameter(this.ext.GPU_DISJOINT_EXT)) return;
    this.ms = gl.getQueryParameter(this.query, gl.QUERY_RESULT) / 1e6;
  }
}
