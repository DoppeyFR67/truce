import { BackSide, DoubleSide } from '../constants.js';
import { getZLayer } from '../core/Object3D.js';
import { Box3 } from '../math/Box3.js';
import { Triangle } from '../math/Triangle.js';
import { Vector3 } from '../math/Vector3.js';

const AXES = [ 'x', 'y', 'z' ];
const PARALLEL = Math.cos( 0.5 * Math.PI / 180 );

const _size = /*@__PURE__*/ new Vector3();
const _union = /*@__PURE__*/ new Box3();

/**
 * Throws if two meshes of a scene would z-fight: they have overlapping triangles
 * on (nearly) the same plane which can be seen from the same side. The check runs
 * on the CPU and needs no renderer. The message is meant to be read by whoever has
 * to fix the scene code, and lists one line per fighting pair of meshes.
 *
 * Not checked: meshes with different layers (see {@link Object3D#zLayer}), invisible
 * objects, materials with `polygonOffset` enabled or `depthTest` disabled, instanced,
 * batched and skinned meshes, and overlaps of a mesh with itself.
 *
 * @param {Object3D} scene - The scene (or sub tree) to check.
 * @param {number} [minGap=0.001] - Surfaces closer than this distance, in world units, fight.
 * @throws {Error} If at least one pair of meshes fights.
 */
function assertNoFights( scene, minGap = 0.001 ) {

	scene.updateWorldMatrix( true, true );
	scene.updateMatrixWorld( true ); // some helpers place themselves in an override of this method

	const meshes = [];

	// shortcut: instanced, batched and skinned meshes are not checked, add them when a scene builds its surfaces that way.
	scene.traverseVisible( ( object ) => {

		if ( ! object.isMesh || object.isInstancedMesh || object.isBatchedMesh || object.isSkinnedMesh ) return;
		if ( object.geometry.getAttribute( 'position' ) === undefined ) return;

		object.geometry.computeBoundingBox();
		const box = object.geometry.boundingBox.clone().applyMatrix4( object.matrixWorld );

		meshes.push( { object, box, zLayer: getZLayer( object ), triangles: null } );

	} );

	const fights = [];

	sweep( meshes, minGap, ( a, b ) => {

		if ( a.zLayer !== null && b.zLayer !== null && a.zLayer !== b.zLayer ) return;

		const fight = findFight( a, b, minGap );

		if ( fight !== null ) {

			fights.push( `- "${ getName( a.object ) }" and "${ getName( b.object ) }": gap ${ format( fight.gap ) } at point (${ formatVector( fight.point ) }), normal (${ formatVector( fight.normal ) })` );

		}

	} );

	if ( fights.length > 0 ) {

		throw new Error( `THREE.assertNoFights(): ${ fights.length } pair(s) of meshes z-fight (surfaces closer than ${ minGap }):\n${ fights.join( '\n' ) }\nTo fix a pair, give the mesh that should be visible a higher zLayer (poster.zLayer = 1 on wall.zLayer = 0, only for WebGPURenderer), make the smaller mesh a Decal child of the other one (wall.add( new Decal( { map } ) )), or move one of them at least ${ minGap } along the listed normal.` );

	}

}

// Calls onPair() for every pair of items whose boxes are closer than gap, until it returns true.

function sweep( items, gap, onPair ) {

	// sweeping the longest axis, a wall facing the x axis would otherwise pair all its triangles
	_union.makeEmpty();
	for ( const item of items ) _union.union( item.box );
	_union.getSize( _size );

	const axis = AXES[ _size.toArray().indexOf( Math.max( _size.x, _size.y, _size.z ) ) ];

	items.sort( ( a, b ) => a.box.min[ axis ] - b.box.min[ axis ] );

	for ( let i = 0; i < items.length; i ++ ) {

		const a = items[ i ].box;

		for ( let j = i + 1; j < items.length; j ++ ) {

			const b = items[ j ].box;

			if ( b.min[ axis ] > a.max[ axis ] + gap ) break;

			if ( b.min.x > a.max.x + gap || a.min.x > b.max.x + gap ||
				b.min.y > a.max.y + gap || a.min.y > b.max.y + gap ||
				b.min.z > a.max.z + gap || a.min.z > b.max.z + gap ) continue;

			if ( onPair( items[ i ], items[ j ] ) === true ) return;

		}

	}

}

function findFight( meshA, meshB, minGap ) {

	const region = meshA.box.clone().expandByScalar( minGap ).intersect( meshB.box.clone().expandByScalar( minGap ) );
	const candidates = [];

	for ( const mesh of [ meshA, meshB ] ) {

		if ( mesh.triangles === null ) mesh.triangles = getWorldTriangles( mesh.object );

		for ( const triangle of mesh.triangles ) {

			if ( triangle.box.intersectsBox( region ) ) candidates.push( triangle );

		}

	}

	let fight = null;

	sweep( candidates, minGap, ( a, b ) => {

		if ( a.object === b.object ) return false;

		// report in a stable order: the normal belongs to a one sided surface if there is one
		fight = a.doubleSided ? testTriangles( b, a, minGap ) : testTriangles( a, b, minGap );

		return fight !== null;

	} );

	return fight;

}

function getWorldTriangles( object ) {

	const geometry = object.geometry;
	const material = object.material;
	const index = geometry.index;
	const count = index !== null ? index.count : geometry.getAttribute( 'position' ).count;

	// three.js flips the front face of mirrored objects, see WebGLRenderer.renderBufferDirect()
	const flip = object.matrixWorld.determinant() < 0 ? - 1 : 1;

	const drawStart = geometry.drawRange.start;
	const drawEnd = Math.min( count, drawStart + geometry.drawRange.count );

	const groups = Array.isArray( material ) ? geometry.groups : [ { start: 0, count: count, materialIndex: 0 } ];
	const triangles = [];

	for ( const group of groups ) {

		const groupMaterial = Array.isArray( material ) ? material[ group.materialIndex ] : material;

		if ( groupMaterial === undefined || groupMaterial.visible === false ) continue;
		if ( groupMaterial.polygonOffset === true || groupMaterial.depthTest === false ) continue;

		const end = Math.min( drawEnd, group.start + group.count );

		for ( let i = Math.max( drawStart, group.start ); i + 2 < end; i += 3 ) {

			const points = [ 0, 1, 2 ].map( ( k ) => {

				const vertex = index !== null ? index.getX( i + k ) : i + k;

				return object.getVertexPosition( vertex, new Vector3() ).applyMatrix4( object.matrixWorld );

			} );

			const [ a, b, c ] = points;
			const area = new Triangle( a, b, c ).getArea();
			const longestSq = Math.max( a.distanceToSquared( b ), b.distanceToSquared( c ), c.distanceToSquared( a ) );

			// slivers have no reliable normal
			if ( ! ( area > longestSq * 1e-7 ) ) continue;

			const normal = Triangle.getNormal( a, b, c, new Vector3() ).multiplyScalar( groupMaterial.side === BackSide ? - flip : flip );

			triangles.push( {
				object,
				points,
				normal, // of the visible side
				doubleSided: groupMaterial.side === DoubleSide,
				box: new Box3().setFromPoints( points )
			} );

		}

	}

	return triangles;

}

// Returns the gap, a point and the normal if the two triangles fight, otherwise null.

function testTriangles( a, b, minGap ) {

	const dot = a.normal.dot( b.normal );

	if ( Math.abs( dot ) < PARALLEL ) return null;
	if ( dot < 0 && ! a.doubleSided && ! b.doubleSided ) return null;

	// project to 2D by dropping the dominant axis of the normal

	const n = a.normal;
	const drop = Math.abs( n.x ) > Math.abs( n.y ) ? ( Math.abs( n.x ) > Math.abs( n.z ) ? 0 : 2 ) : ( Math.abs( n.y ) > Math.abs( n.z ) ? 1 : 2 );
	const u = AXES[ ( drop + 1 ) % 3 ];
	const v = AXES[ ( drop + 2 ) % 3 ];

	const clip = project( a.points, u, v );
	let polygon = project( b.points, u, v );
	const minArea = Math.min( getArea( clip ), getArea( polygon ) );

	for ( let i = 0; i < 3 && polygon.length > 0; i ++ ) {

		polygon = clipPolygon( polygon, clip[ i ], clip[ ( i + 1 ) % 3 ] );

	}

	// shared edges and corners leave no area, apart from rounding noise
	const area = getArea( polygon );
	if ( ! ( area > minArea * 1e-4 ) ) return null;

	// area weighted centroid of the overlap, lifted back onto the plane of a

	let x = 0, y = 0;

	for ( let i = 1; i < polygon.length - 1; i ++ ) {

		const triangle = [ polygon[ 0 ], polygon[ i ], polygon[ i + 1 ] ];
		const weight = getArea( triangle ) / area / 3;

		for ( const p of triangle ) {

			x += p[ 0 ] * weight;
			y += p[ 1 ] * weight;

		}

	}

	const origin = a.points[ 0 ];
	const point = new Vector3();
	const w = AXES[ drop ];

	point[ u ] = x;
	point[ v ] = y;
	point[ w ] = origin[ w ] - ( n[ u ] * ( x - origin[ u ] ) + n[ v ] * ( y - origin[ v ] ) ) / n[ w ];

	// shortcut: the gap is sampled at the centroid only, take the minimum over the polygon if slightly tilted surfaces are missed.
	const gap = Math.abs( b.normal.dot( _size.subVectors( point, b.points[ 0 ] ) ) );

	// tolerance so that moving a mesh by exactly minGap is enough despite rounding
	if ( ! ( gap < minGap * 0.999 ) ) return null;

	return { gap, point, normal: n };

}

// counter clockwise 2D corners

function project( points, u, v ) {

	const result = points.map( ( p ) => [ p[ u ], p[ v ] ] );

	if ( getSignedArea( result ) < 0 ) result.reverse();

	return result;

}

function getSignedArea( polygon ) {

	let area = 0;

	// relative to the first corner, to keep precision far from the origin
	for ( let i = 1; i < polygon.length - 1; i ++ ) {

		area += cross( polygon[ 0 ], polygon[ i ], polygon[ i + 1 ] );

	}

	return area * 0.5;

}

function getArea( polygon ) {

	return Math.abs( getSignedArea( polygon ) );

}

function cross( a, b, p ) {

	return ( b[ 0 ] - a[ 0 ] ) * ( p[ 1 ] - a[ 1 ] ) - ( b[ 1 ] - a[ 1 ] ) * ( p[ 0 ] - a[ 0 ] );

}

// Sutherland-Hodgman step: keeps the part of the polygon left of the edge a-b.

function clipPolygon( polygon, a, b ) {

	const result = [];

	for ( let i = 0; i < polygon.length; i ++ ) {

		const p = polygon[ i ];
		const q = polygon[ ( i + 1 ) % polygon.length ];
		const dp = cross( a, b, p );
		const dq = cross( a, b, q );

		if ( dp >= 0 ) result.push( p );

		if ( ( dp < 0 && dq > 0 ) || ( dp > 0 && dq < 0 ) ) {

			const t = dp / ( dp - dq );

			result.push( [ p[ 0 ] + ( q[ 0 ] - p[ 0 ] ) * t, p[ 1 ] + ( q[ 1 ] - p[ 1 ] ) * t ] );

		}

	}

	return result;

}

function getName( object ) {

	return object.name || `${ object.type } ${ object.uuid }`;

}

function format( value ) {

	return String( Number( value.toFixed( 5 ) ) );

}

function formatVector( vector ) {

	return vector.toArray().map( format ).join( ', ' );

}

export { assertNoFights };
