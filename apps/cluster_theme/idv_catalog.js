'use strict';
// Only offline checked adapters can join the driving-mode router.
const themes = [Object.assign({}, require('./idv_chicane'), {
    pixels: () => require('zlib').inflateSync(Buffer.from(require('./idv_chicane_thumb'),'base64'))
})];
themes.push(Object.assign({},require('./id8_m'),{
    pixels:()=>require('zlib').inflateSync(Buffer.from(require('./id8_m_thumb'),'base64'))
}));
themes.push(Object.assign({},require('./id8_track'),{
    pixels:()=>require('zlib').inflateSync(Buffer.from(require('./id8_track_thumb'),'base64'))
}));
const findTheme = id => themes.find(t => t.id === id);
module.exports = { themes, findTheme };
