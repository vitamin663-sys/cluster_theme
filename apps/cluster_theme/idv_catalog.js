'use strict';
// Only offline checked adapters can join the driving-mode router.
const themes = [Object.assign({}, require('./idv_chicane'), {
    pixels: () => require('zlib').inflateSync(Buffer.from(require('./idv_chicane_thumb'),'base64'))
})];
const findTheme = id => themes.find(t => t.id === id);
module.exports = { themes, findTheme };
