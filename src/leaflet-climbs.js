import {Control, DivIcon, DomEvent, LayerGroup, Marker, Polyline, Util, version} from 'leaflet';
import {Track} from './track.js';
import {COLORS, LABELS, Panel, colorOf, describe, paddingFor, withDefaults} from './panel.js';

export {findClimbs, parseTrack} from './find.js';

// Leaflet 1 sends mouse events, Leaflet 2 pointer events
const [MOVE, OUT] = version.startsWith('1.') ? ['mousemove', 'mouseout'] : ['pointermove', 'pointerout'];
const latLngs = points => points.map(p => [p.lat, p.lon]);

/** A layer that finds the climbs of a track, colours them by gradient and shows their profiles in a panel. */
export class Climbs extends LayerGroup {
	static COLORS = COLORS;
	static LABELS = LABELS;

	constructor(track, options) {
		super();
		Util.setOptions(this, withDefaults(options));
		this._selected = null;
		if (this.options.panel) {
			this._panel = new Panel(this.options, {onSelect: i => this.select(i), onMove: km => this._move(km, true)});
			this._control = new Control({position: this.options.position});
			this._control.onAdd = () => {
				DomEvent.disableClickPropagation(this._panel.element);
				DomEvent.disableScrollPropagation(this._panel.element);
				return this._panel.element;
			};
		}
		this.setTrack(track);
	}

	onAdd(map) {
		super.onAdd(map);
		this._control?.addTo(map);
		return this;
	}

	onRemove(map) {
		this._move(null);
		this._control?.remove();
		return super.onRemove(map);
	}

	/** Replaces the track. */
	setTrack(track) {
		this._move(null);
		// Leaflet writes number arrays as [lat, lng]; GeoJSON objects keep their own order
		this._track = new Track(track, this.options, false);
		this._selected = null;
		this._draw();
		this._panel?.setTrack(this._track);
		this.fire('climbsfound', {climbs: this.getClimbs()});
		return this;
	}

	getClimbs() {
		return this._track.climbs;
	}

	getBounds() {
		return new Polyline(latLngs(this._track.points)).getBounds();
	}

	/** Chooses a climb by its number from 0 and moves the map to it; `null` goes back to the whole route. */
	select(index) {
		const climb = index === null ? null : this._track.climbs[index];
		if (climb === undefined) { return this; }
		this._move(null);
		this._selected = index;
		for (const {lines, badge, climb: c} of this._drawn) {
			const chosen = c === climb;
			for (const line of lines) {
				line.setStyle({weight: this.options.weight + (chosen ? 3 : 1)});
				if (chosen && this._map) { line.bringToFront(); }
			}
			badge.getElement()?.classList.toggle('climbs-chosen', chosen);
			badge.setZIndexOffset(chosen ? 1000 : 0);
		}
		this._panel?.show(index);
		if (this.options.fit) { this.fit(); }
		this.fire('climbselect', {climb});
		return this;
	}

	/** Moves the map to the chosen climb, or to the whole route, clear of the panel. */
	fit() {
		const map = this._map, climb = this._track.climbs[this._selected];
		if (!map || !this._track.points.length) { return this; }
		const pad = paddingFor(map.getContainer(), this._panel?.element);
		const bounds = climb ? new Polyline(latLngs(this._track.slice(climb.startKm, climb.endKm))).getBounds() : this.getBounds();
		map.fitBounds(bounds, {paddingTopLeft: [pad.left, pad.top], paddingBottomRight: [pad.right, pad.bottom]});
		return this;
	}

	_draw() {
		const {trackColor, weight, colors} = this.options, track = this._track;
		this.clearLayers();
		this._drawn = [];
		if (track.points.length < 2) { return; }
		const all = latLngs(track.points);
		this.addLayer(new Polyline(all, {color: '#fff', weight: weight + 3, opacity: 0.9, interactive: false}));
		this.addLayer(new Polyline(all, {color: trackColor, weight, opacity: 1, interactive: false}));
		for (const climb of track.climbs) {
			const lines = climb.sections.map(s => new Polyline(latLngs(track.slice(s.startKm, s.endKm)), {color: colorOf(s.grade, colors), weight: weight + 1, opacity: 1, lineCap: 'butt', bubblingPointerEvents: false, bubblingMouseEvents: false}));
			const badge = new Marker(latLngs([track.pointAt(climb.endKm)])[0], {
				title: describe(climb, this.options),
				icon: new DivIcon({className: 'climbs-badge', html: String(climb.index + 1), iconSize: [26, 26]})
			});
			badge.on('add', () => badge.getElement()?.setAttribute('aria-label', describe(climb, this.options)));
			badge.on('click', () => this.select(climb.index));
			for (const line of lines) {
				line.on('click', () => this.select(climb.index));
				line.on(MOVE, e => { if (climb.index === this._selected) { this._move(track.nearestKm(climb, e.latlng), true); } });
				line.on(OUT, () => this._move(null, true));
				this.addLayer(line);
			}
			this.addLayer(badge);
			this._drawn.push({climb, lines, badge});
		}
	}

	/** Shows the same place on the map and on the profile. */
	_move(km, tell) {
		if (km === null) {
			this._here?.remove();
			this._here = null;
		} else if (this._map) {
			const at = latLngs([this._track.pointAt(km)])[0];
			this._here ??= new Marker(at, {icon: new DivIcon({className: 'climbs-here', iconSize: [16, 16]}), interactive: false, keyboard: false, zIndexOffset: 2000}).addTo(this._map);
			this._here.setLatLng(at);
		}
		if (!tell) { return; }
		this._panel?.move(km);
		this.fire('climbmove', {km, climb: this._track.climbs[this._selected] ?? null});
	}
}
