import {Map, TileLayer} from 'leaflet';
import {Climbs, parseTrack} from 'leaflet-climbs';

const map = new Map('map');
new TileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}).addTo(map);
let climbs;

function show(text, name) {
	climbs?.remove();
	climbs = new Climbs(text, {name});
	map.fitBounds(climbs.getBounds());
	climbs.addTo(map).fit();
}

const passes = {'sella-ronda': ['Passo Gardena', 'Passo Sella', 'Passo Pordoi', 'Passo Campolongo'], 'mont-ventoux': ['Mont Ventoux from Bédoin'], 'alpe-dhuez': ["Alpe d'Huez"]};
const note = document.getElementById('note'), routes = [...document.querySelectorAll('[data-route]')];

async function open(route) {
	const text = await (await fetch(`demo/tracks/${route}.gpx`)).text();
	routes.forEach(b => b.setAttribute('aria-pressed', b.dataset.route === route));
	note.textContent = '';
	show(text, climb => passes[route][climb.index]);
}

async function openFile(file) {
	if (!file) { return; }
	const text = await file.text(), points = parseTrack(text);
	if (points.length < 2) { note.textContent = `There is no track in ${file.name}. Choose a GPX or TCX file.`; return; }
	routes.forEach(b => b.setAttribute('aria-pressed', false));
	note.textContent = '';
	show(text);
}

routes.forEach(b => b.addEventListener('click', () => open(b.dataset.route)));
document.getElementById('file').addEventListener('change', e => { openFile(e.target.files[0]); e.target.value = ''; });
const box = document.getElementById('map');
for (const type of ['dragover', 'dragleave', 'drop']) {
	addEventListener(type, e => {
		e.preventDefault();
		box.classList.toggle('drop', type === 'dragover');
		if (type === 'drop') { openFile(e.dataTransfer.files[0]); }
	});
}

open('sella-ronda');
