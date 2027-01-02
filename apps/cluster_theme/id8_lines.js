'use strict';
// ID8 M's thin bright strokes, drawn by the shader at the panel's resolution. In the art they were enlarged with
// the dial (1.05, nearest texel) and showed steps. Coordinates are v34's own (viewBox 0 225 2250 843.75), drawn
// into the 1920 x 720 source. The centre pair meets the bottom lines in their colour and weight (the owner).
const K = 1920 / 2250, Y0 = 225;
const at = p => [p[0] * K, (p[1] - Y0) * K];
const stroke = (colour, width, points) => ({ colour, w: width * K, points: points.map(at) });
// They belong to the closed face: they move out and fade as a BC widget opens.
const CENTRE = [
    stroke('#00cbff', 9.3, [[932, 400], [1183, 838], [1152, 901.5]]),
    stroke('#ff4235', 7.3, [[1112.3, 602], [1274, 903]])
];
// The fuel and oil gauges' edges, parallel to the speed and rpm rails beside them.
const GAUGE = [
    stroke('#fffdf7', 3, [[421.05, 666], [545, 872]]),
    stroke('#fffdf7', 3, [[1870.6, 695], [1777, 848]]),
    stroke('#ff0915', 3, [[1887.1, 668], [1871.8, 693]]),
    stroke('#73ddff', 3, [[1775.2, 851], [1760.5, 875]])
];

const f = (n, k) => { const s = String(Math.round(n * (k || 100)) / (k || 100)); return (s.indexOf('.') < 0 ? s + '.' : s).replace(/^(-?)0\.(?=\d)/, "$1."); };
const vec2 = (p, k) => 'vec2(' + f(p[0], k) + ',' + f(p[1], k) + ')';
const vec3 = c => 'vec3(' + [1, 3, 5].map(i => f(parseInt(c.slice(i, i + 2), 16) / 255)).join(',') + ')';
const unit = (a, b) => { const x = b[0] - a[0], y = b[1] - a[1], n = Math.hypot(x, y); return [x / n, y / n]; };

// Distance to the stroke's outline, source px: butt ends, a mitred joint.
function distance(s) {
    const P = s.points, parts = [];
    for (let i = 0; i + 1 < P.length; i++) {
        const a = P[i], b = P[i + 1], d = unit(a, b), len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const pre = i ? s.w : 0, post = i + 2 < P.length ? s.w : 0;
        let e = 'seg(p,' + vec2(a) + ',' + vec2(d, 1e4) + ',' + f(-pre) + ',' + f(len + post) + ',' + f(s.w / 2) + ')';
        const cut = (v, before, after, side) => {
            const u = unit(before, v), w = unit(v, after), n = unit([0, 0], [u[0] + w[0], u[1] + w[1]]);
            e = 'max(' + e + ',' + side + 'dot(p-' + vec2(v) + ',' + vec2(n, 1e3) + ')-1.)';   // (overlap: no seam)
        };
        if (i) cut(a, P[i - 1], b, '-');
        if (i + 2 < P.length) cut(b, a, P[i + 2], '');
        parts.push(e);
    }
    return parts.reduce((x, y) => 'min(' + x + ',' + y + ')');
}
// `scale`: panel px per source px, for the edge's one pixel of coverage.
function glsl(scale, moving) {
    const nearest = list => list.reduce((x, y) => 'min(' + x + ',' + y + ')');
    // one paint for each colour
    const paint = (list, into, point) => [...new Set(list.map(s => s.colour))].map(c => into + '=ink(' + into + ',' +
        nearest(list.filter(s => s.colour === c).map(distance)).replace(/\bp\b/g, point) + ',' + vec3(c) + ');').join('\n');
    const open = moving ? 'u_bc.x' : '1.-u_closed';
    return ['float seg(vec2 p,vec2 a,vec2 d,float from,float to,float hw){',
        'vec2 q=p-a; float t=dot(q,d);',
        'return max(abs(q.x*d.y-q.y*d.x)-hw,max(from-t,t-to));}',
        'vec3 ink(vec3 c,float d,vec3 k){return mix(c,k,clamp(.5-' + f(scale) + '*d,0.,1.));}',
        'vec3 strokes(vec3 rgb,vec2 p){',
        'if(p.y<140.||p.y>580.)return rgb;',
        paint(GAUGE, 'rgb', 'p'),
        'float open=' + open + '; if(open>=1.)return rgb;',
        // slide out with the face, along the split bcFace() makes between the two
        'vec2 l=p+vec2(210.*open,0.),r=p-vec2(210.*open,0.); vec3 m=rgb;',
        paint([CENTRE[0]], 'm', 'l'), paint([CENTRE[1]], 'm', 'r'),
        'return mix(rgb,m,1.-open); }'].join('\n');
}
// The software preview: the same strokes on the source-sized canvas.
function draw(cv, closed) {
    GAUGE.concat(closed ? CENTRE : []).forEach(s => {
        for (let i = 0; i + 1 < s.points.length; i++) {
            const a = s.points[i], b = s.points[i + 1];
            cv.line(a[0], a[1], b[0], b[1], s.w, s.colour);
        }
    });
}
module.exports = { CENTRE, GAUGE, glsl, draw };
