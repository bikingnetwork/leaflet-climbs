import {build} from 'esbuild';
import {copyFile} from 'node:fs/promises';

// a module for bundlers and import maps, and a script that adds the class to the global L
await build({entryPoints: ['src/leaflet-climbs.js'], bundle: true, format: 'esm', external: ['leaflet'], outfile: 'dist/leaflet-climbs.js'});
await build({
	entryPoints: ['build/global.js'], bundle: true, format: 'iife', minify: true, target: 'es2022', outfile: 'dist/leaflet-climbs-global.js',
	plugins: [{name: 'global', setup(b) {
		b.onResolve({filter: /^leaflet$/}, () => ({path: 'L', namespace: 'global'}));
		b.onLoad({filter: /.*/, namespace: 'global'}, () => ({contents: 'module.exports = window.L', loader: 'js'}));
	}}]
});
await copyFile('src/leaflet-climbs.css', 'dist/leaflet-climbs.css');
