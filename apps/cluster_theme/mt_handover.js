'use strict';
// A client sends JSON messages at once and holds pictures back while its socket is full. A drop sent then would
// reach the service before the picture that replaces what is dropped.
function pending(cr) {
    let n = false;
    if (cr && cr.layers) cr.layers.forEach(l => { if (l.kind === 'asset' && (l.whole || (l.dirty && l.dirty.length))) n = true; });
    return n;
}
module.exports = { pending };
