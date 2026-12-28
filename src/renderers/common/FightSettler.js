import { getZLayer } from '../../core/Object3D.js';
import { FightEntry, FightFinder, describeFight, isPlainMaterial } from '../../extras/FightFinder.js';
import { warn } from '../../utils.js';
import { describe } from './StandardDrawingPipeline.js';

// Milliseconds per frame. A scene that is drawn for the first time compiles its shaders in that frame anyway.
const BUDGET = 1;
const FIRST_BUDGET = 50;

// The objects that are checked for changes per frame.
const VISITS = 500;

// The smallest part of a layer that keeps two surfaces apart, see ZLayer.js.
const STEP = 0.5;

// Offsets stay below this number of layers if possible. An object that is in front of too many others for it
// gets the lowest free place instead, so that a row of overlapping tiles does not climb towards the camera.
const MAX_OFFSET = 2;

const GAP = 0.001;

// An object that moves forward takes along what is this close in front of it, for example a pane of glass.
const REACH = 0.02;

const MAX_CONTACTS = 64;
const MAX_LINES = 20;

// A game can place new decals all the time, so the console is only written to this many times per scene.
const MAX_REPORTS = 20;

const _taken = /*@__PURE__*/ new Set();

class SceneState {

	constructor() {

		this.finder = new FightFinder( {
			gap: GAP,
			strict: true,
			reach: REACH,
			maxContacts: MAX_CONTACTS,
			accept: ( a, b ) => Math.abs( a.zLayer - b.zLayer ) <= MAX_OFFSET
		} );

		this.frameId = - 1;
		this.first = true;

		this.entries = new Map();
		this.stack = [];
		this.cycle = 0;
		this.seen = 0; // in this cycle

		this.queue = [];
		this.selfQueue = [];
		this.job = null;

		this.dirty = new Set();
		this.solveTime = 0;
		this.lastSolve = 0;

		this.fights = new Map(); // that nobody was told about, with their contact, or the entry that fights with itself
		this.told = new Set();
		this.reports = 0;

	}

}

/**
 * Finds meshes of the same layer that are on the same plane, and gives one of them an offset
 * of a part of a layer, see {@link Renderer#settleFights}.
 *
 * @private
 */
class FightSettler {

	/**
	 * Constructs a new settler.
	 */
	constructor() {

		this._states = new WeakMap();

	}

	/**
	 * Continues the search in a scene, once per frame. The world matrices must be up to date.
	 *
	 * @param {Scene} scene - The scene.
	 * @param {number} frameId - The current frame.
	 * @param {boolean} enabled - Whether to search. Otherwise what was settled before is undone.
	 */
	update( scene, frameId, enabled ) {

		let state = this._states.get( scene );

		if ( enabled === false ) {

			if ( state === undefined ) return;

			for ( const object of state.entries.keys() ) setOffset( object, 0 );
			this._states.delete( scene );
			return;

		}

		if ( state === undefined ) this._states.set( scene, state = new SceneState() );
		if ( state.frameId === frameId ) return;

		state.frameId = frameId;

		const start = performance.now();
		const deadline = start + ( state.first ? FIRST_BUDGET : BUDGET );

		this._visit( state, scene, state.first ? Infinity : VISITS, deadline );

		// a scene that is still empty has its first frame later

		if ( state.entries.size > 0 ) state.first = false;

		if ( state.job === null && ( state.queue.length > 0 || state.selfQueue.length > 0 ) ) state.job = work( state );

		while ( state.job !== null && performance.now() < deadline ) {

			if ( state.job.next().done === true ) state.job = null;

		}

	}

	// Walks through a part of the scene and queues what is new, gone or has come to rest.

	_visit( state, scene, count, deadline ) {

		const { stack, entries } = state;

		if ( stack.length === 0 ) {

			stack.push( scene );
			state.cycle ++;
			state.seen = 0;

		}

		for ( let i = 1; stack.length > 0 && i <= count; i ++ ) {

			const object = stack.pop();
			if ( object.visible === false ) continue;

			if ( object.isMesh === true && object.isSkinnedMesh !== true ) this._visitMesh( state, object );

			const children = object.children;
			for ( let c = children.length - 1; c >= 0; c -- ) stack.push( children[ c ] );

			if ( i % 64 === 0 && performance.now() > deadline ) break;

		}

		if ( stack.length === 0 && state.seen !== entries.size ) {

			for ( const [ object, entry ] of entries ) {

				if ( entry.cycle === state.cycle ) continue;

				entries.delete( object );
				entry.active = false;
				entry.gone = true;
				state.queue.push( entry );

			}

		}

	}

	_visitMesh( state, object ) {

		let entry = state.entries.get( object );

		if ( entry === undefined ) {

			// the renderer complains about these

			if ( Number.isFinite( getZLayer( object ) ) === false ) return;

			// tested where it is, because the parts of something that moves are at rest relative to each other

			entry = new FightEntry( object );
			entry.moving = false;
			entry.gone = false;
			entry.queued = true;
			entry.transparent = false;
			entry.rank = 0;
			entry.place = 0;
			entry.level = 0;

			state.entries.set( object, entry );
			state.queue.push( entry );

		} else if ( entry.read() ) {

			entry.moving = true;
			entry.active = false;

		} else if ( entry.moving ) {

			entry.moving = false;

			if ( entry.queued === false ) {

				entry.queued = true;
				state.queue.push( entry );

			}

		}

		entry.cycle = state.cycle;
		state.seen ++;

	}

}

function* work( state ) {

	const { finder, queue, selfQueue, dirty } = state;

	state.lastSolve = performance.now();

	for ( let i = 0; i < queue.length; i ++ ) {

		const entry = queue[ i ];
		entry.queued = false;

		if ( entry.gone ) {

			yield* finder.remove( entry );

			for ( const other of entry.contacts.keys() ) {

				other.contacts.delete( entry );
				dirty.add( other );

			}

			entry.contacts.clear();
			dirty.delete( entry );

		} else if ( entry.moving === false ) {

			for ( const other of entry.contacts.keys() ) dirty.add( other );

			yield* finder.update( entry );

			dirty.add( entry );
			selfQueue.push( entry );

		}

		// objects that touch each other are settled together, so not for each new one

		if ( performance.now() - state.lastSolve > state.solveTime * 8 + BUDGET ) yield* solve( state );

		// new objects can arrive as fast as others are done

		if ( i === 1023 ) {

			queue.splice( 0, i + 1 );
			i = - 1;
			yield* report( state );

		}

		yield;

	}

	queue.length = 0;

	yield* solve( state );

	yield* report( state );

	while ( selfQueue.length > 0 && queue.length === 0 ) {

		const entry = selfQueue.pop();

		if ( entry.gone || entry.active === false ) continue;

		yield* finder.testSelf( entry );

		if ( entry.selfFight !== null ) state.fights.set( entry.selfFight, entry );

		yield;

	}

	yield* report( state );

}

// Finds the offsets of all objects that are connected with the changed ones.

function* solve( state ) {

	const { dirty, fights } = state;

	if ( dirty.size === 0 ) return;

	const start = performance.now();
	const found = new Set();

	for ( const entry of dirty ) {

		// most objects touch nothing

		if ( entry.contacts.size > 0 ) found.add( entry );
		else if ( entry.gone === false ) setOffset( entry.object, 0 );

	}

	dirty.clear();

	let work = 0;

	for ( const entry of found ) {

		for ( const other of entry.contacts.keys() ) found.add( other );

		entry.transparent = [ entry.material ].flat().every( ( material ) => material?.transparent === true );
		entry.rank = Math.round( Math.log2( entry.size ) * 100 ); // rotations round the size

		work += 16 + entry.contacts.size;

		if ( work > 1024 ) {

			work = 0;
			yield;

		}

	}

	// what is drawn last gets in front, and otherwise the smaller one

	const order = Array.from( found ).sort( ( a, b ) => a.zLayer - b.zLayer || a.object.renderOrder - b.object.renderOrder || a.transparent - b.transparent || b.rank - a.rank || a.object.id - b.object.id );

	order.forEach( ( entry, i ) => entry.place = i );

	// objects can be in front of each other in a circle and push each other up to the limit. then only the fights count

	if ( ( yield* setLevels( order, true ) ) === false ) yield* setLevels( order, false );

	// all at once, so that no picture shows a part of it

	for ( const entry of order ) setOffset( entry.object, entry.level - entry.zLayer );

	for ( const entry of order ) {

		for ( const [ other, contact ] of entry.contacts ) {

			const { fight } = contact;
			if ( fight !== null && fight.opposite === false && entry.zLayer === other.zLayer && entry.place < other.place ) fights.set( fight, contact );

		}

		work += entry.contacts.size;

		if ( work > 1024 ) {

			work = 0;
			yield;

		}

	}

	state.lastSolve = performance.now();
	state.solveTime = state.lastSolve - start;

}

// Returns whether all levels are below the limit.

function* setLevels( order, keepOrder ) {

	let changed = true;
	let limited = false;
	let work = 0;

	for ( const entry of order ) entry.level = entry.zLayer;

	for ( let pass = 0; pass < 8 && changed; pass ++ ) {

		changed = false;

		for ( let i = 0; i < order.length; i ++ ) {

			const entry = order[ i ];
			const { level, free } = getLevel( entry, keepOrder );

			if ( level !== entry.level ) changed = true;
			if ( free === false ) limited = true;
			entry.level = level;

			work += 16 + entry.contacts.size;

			if ( work > 1024 ) {

				work = 0;
				yield;

			}

		}

	}

	return limited === false;

}

function getLevel( entry, keepOrder ) {

	const { zLayer, contacts, place } = entry;
	const max = zLayer + MAX_OFFSET;

	let lowest = zLayer; // that the layers of the user allow
	let level = zLayer;

	for ( const [ other, { fight, front } ] of contacts ) {

		if ( other.zLayer < zLayer ) {

			lowest = Math.max( lowest, other.level + Math.min( STEP, zLayer - other.zLayer ) );

		} else if ( other.zLayer === zLayer ) {

			if ( fight !== null ) {

				if ( other.place < place ) level = Math.max( level, other.level + STEP );

			} else if ( keepOrder && front.get( entry ) > 0 ) {

				// what is in front already stays there, a clear step is only better if there is room for it

				const step = front.get( entry ) === 2 && front.get( other ) === 0 ? STEP : 0;
				level = Math.max( level, Math.min( other.level + step, max ) );

			}

		}

	}

	level = Math.max( level, lowest );
	if ( level <= max ) return { level, free: true };

	// there are far fewer levels than contacts

	_taken.clear();

	for ( const [ other, { fight } ] of contacts ) {

		if ( fight !== null && other.zLayer === zLayer && other.place < place ) _taken.add( other.level );

	}

	level = lowest;

	while ( isTaken( level ) ) level += STEP;

	return { level, free: false };

}

function isTaken( level ) {

	for ( const other of _taken ) if ( Math.abs( other - level ) < STEP ) return true;

	return false;

}

function setOffset( object, offset ) {

	if ( object._zLayerOffset === offset ) return;

	object._zLayerOffset = offset;

	// a recorded render bundle has the shaders of the previous layer

	for ( let parent = object.parent; parent !== null; parent = parent.parent ) {

		if ( parent.isBundleGroup === true ) parent.needsUpdate = true;

	}

}

// Tells once about every pair, except for those where nobody could see a difference.

function* report( state ) {

	const { fights, told } = state;

	if ( state.reports >= MAX_REPORTS ) fights.clear();
	if ( fights.size === 0 ) return;

	const settled = [], left = [];
	let work = 0;

	const add = ( lines, getLine ) => lines.push( lines.length < MAX_LINES ? getLine() : '' );

	for ( const [ fight, source ] of fights ) {

		if ( ++ work % 32 === 0 ) yield;

		if ( source.selfFight === fight ) {

			const { object } = source;
			const key = `${ object.id }`;
			if ( told.has( key ) ) continue;
			told.add( key );

			const { instanceA, instanceB } = fight;
			const where = instanceA === instanceB ? 'has two surfaces on the same plane' : `has its instances ${ instanceB } and ${ instanceA } on the same plane`;

			add( left, () => `- ${ describe( object ) } ${ where }: ${ describeFight( fight ) }` );
			continue;

		}

		if ( source.fight !== fight ) continue;

		const [ a, b ] = source.front.keys();
		const key = `${ Math.min( a.object.id, b.object.id ) }:${ Math.max( a.object.id, b.object.id ) }`;
		if ( a.contacts.get( b ) !== source || told.has( key ) ) continue;
		told.add( key );

		if ( a.material === b.material && Array.isArray( a.material ) === false && isPlainMaterial( a.material ) ) continue;

		const [ back, front ] = a.object._zLayerOffset < b.object._zLayerOffset ? [ a, b ] : [ b, a ];

		add( settled, () => `- ${ describe( front.object ) } is now in front of ${ describe( back.object ) }: ${ describeFight( fight ) }` );

	}

	fights.clear();

	const list = ( lines ) => lines.slice( 0, MAX_LINES ).join( '\n' ) + ( lines.length > MAX_LINES ? `\n- and ${ lines.length - MAX_LINES } more` : '' );

	if ( settled.length > 0 ) {

		warn( `WebGPURenderer: ${ settled.length } pair(s) of meshes share a plane and a zLayer. They would flicker, so one of them was put in front:\n${ list( settled ) }\nTo decide it yourself, give the mesh that should be visible a higher zLayer than the other one (poster.zLayer = 1 on wall.zLayer = 0). renderer.settleFights = false turns this off.` );

	}

	if ( left.length > 0 ) {

		warn( `WebGPURenderer: ${ left.length } mesh(es) flicker, because they fight with themselves:\n${ list( left ) }\nA zLayer belongs to a whole mesh, so it cannot settle this. Remove one of the surfaces, move it along the listed normal, or make it a mesh of its own with a higher zLayer.` );

	}

	if ( settled.length + left.length > 0 && ++ state.reports === MAX_REPORTS ) {

		told.clear();
		warn( 'WebGPURenderer: Many meshes share a plane in this scene, so this is the last message about it.' );

	}

}

export default FightSettler;
