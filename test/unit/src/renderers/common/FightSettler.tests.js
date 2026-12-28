import FightSettler from '../../../../../src/renderers/common/FightSettler.js';

import {
	BoxGeometry, Group, InstancedMesh, LinearSRGBColorSpace, Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, RenderTarget, Scene
} from '../../../../../src/Three.Core.js';
import { getConsoleFunction, setConsoleFunction } from '../../../../../src/utils.js';
import { BundleGroup } from 'three/webgpu';
import { getSharedRenderer } from '../../nodes/tsl/gpu-test-utils.js';

function createPlane( name, size, z = 0, zLayer = 0 ) {

	const mesh = new Mesh( new PlaneGeometry( size, size ), new MeshBasicMaterial() );
	mesh.name = name;
	mesh.position.z = z;
	mesh.zLayer = zLayer;
	return mesh;

}

// Runs as many frames as it takes to see that everything is at rest, and returns what was written to the console.
function createRun( scene ) {

	const settler = new FightSettler();
	let frame = 0;

	return ( { frames = 10, enabled = true } = {} ) => {

		const messages = [];
		const previous = getConsoleFunction();
		setConsoleFunction( ( type, message ) => messages.push( message ) );

		try {

			for ( let i = 0; i < frames; i ++ ) {

				scene.updateMatrixWorld();
				settler.update( scene, frame ++, enabled );

			}

		} finally {

			setConsoleFunction( previous );

		}

		return messages.join( '\n' );

	};

}

const getOffsets = ( ...objects ) => objects.map( ( object ) => object._zLayerOffset );

export default QUnit.module( 'Renderers', () => {

	QUnit.module( 'FightSettler', () => {

		QUnit.test( 'Puts the smaller one in front and says so once', ( assert ) => {

			const poster = createPlane( 'poster', 1 );
			const wall = createPlane( 'wall', 4 );
			const far = createPlane( 'far', 4, - 1 );
			const run = createRun( new Scene().add( poster, wall, far ) );

			const message = run( { frames: 1 } );
			assert.deepEqual( getOffsets( poster, wall, far ), [ 0.5, 0, 0 ], 'In the first frame' );
			assert.ok( message.includes( 'Mesh "poster" in Scene is now in front of Mesh "wall" in Scene: gap 0' ), 'Names both' );
			assert.ok( message.includes( 'zLayer = 1' ), 'Says how to decide it' );
			assert.deepEqual( [ poster.zLayer, wall.zLayer ], [ 0, 0 ], 'The layers of the user stay' );
			assert.strictEqual( run(), '', 'Says it once' );

			wall.renderOrder = 1;
			poster.position.x = 0.1;
			run();
			assert.deepEqual( getOffsets( poster, wall ), [ 0, 0.5 ], 'The render order comes first' );

		} );

		QUnit.test( 'Layers of the user win', ( assert ) => {

			const wall = createPlane( 'wall', 4 );
			const board = createPlane( 'board', 3 );
			const note = createPlane( 'note', 2 );
			const poster = createPlane( 'poster', 5, 0, 1 );
			const run = createRun( new Scene().add( wall, board, note, poster ) );

			run();
			assert.deepEqual( getOffsets( wall, board, note ), [ 0, 0.5, 1 ], 'Three on one plane' );
			assert.strictEqual( poster._zLayerOffset, 0.5, 'Still in front of all of them' );

			board.zLayer = 1;
			note.zLayer = 2;
			poster.zLayer = 3;
			run();
			assert.deepEqual( getOffsets( wall, board, note, poster ), [ 0, 0, 0, 0 ], 'Nothing left to settle' );

		} );

		QUnit.test( 'Keeps the order of what is close in front', ( assert ) => {

			const wall = createPlane( 'wall', 4 );
			const picture = createPlane( 'picture', 1 );
			const glass = createPlane( 'glass', 1, 0.005 );
			const lamp = createPlane( 'lamp', 1, 0.5 );
			createRun( new Scene().add( wall, picture, glass, lamp ) )();

			assert.deepEqual( getOffsets( wall, picture, glass, lamp ), [ 0, 0.5, 0.5, 0 ] );

			// closer than a millimetre, but still behind

			const paper = createPlane( 'paper', 1, - 0.0005 );
			const desk = createPlane( 'desk', 4 );
			createRun( new Scene().add( paper, desk ) )();

			assert.deepEqual( getOffsets( paper, desk ), [ 0, 0.5 ] );

		} );

		QUnit.test( 'A row does not climb', ( assert ) => {

			const scene = new Scene();

			for ( let i = 0; i < 50; i ++ ) {

				const tile = createPlane( `tile ${ i }`, 1.1 );
				tile.position.x = i;
				scene.add( tile );

			}

			createRun( scene )();

			const offsets = getOffsets( ...scene.children );
			assert.ok( Math.max( ...offsets ) <= 2, 'Few steps' );
			assert.ok( offsets.every( ( offset, i ) => i === 0 || Math.abs( offset - offsets[ i - 1 ] ) >= 0.5 ), 'Neighbours differ' );

		} );

		QUnit.test( 'A wall with many posters', ( assert ) => {

			const scene = new Scene().add( createPlane( 'wall', 400 ) );
			const posters = Array.from( { length: 150 }, ( _, i ) => createPlane( `poster ${ i }`, 1 ) );
			posters.forEach( ( poster, i ) => poster.position.setX( i * 2 - 150 ) );
			scene.add( ...posters );
			createRun( scene )( { frames: 200 } );

			assert.ok( posters.every( ( poster ) => poster._zLayerOffset === 0.5 ), 'All of them are in front' );

		} );

		QUnit.test( 'Does not flood the console', ( assert ) => {

			const scene = new Scene().add( createPlane( 'wall', 4 ) );
			const run = createRun( scene );
			let messages = 0;

			for ( let i = 0; i < 30; i ++ ) {

				scene.add( createPlane( `decal ${ i }`, 1 ) );
				if ( run() !== '' ) messages ++;

			}

			assert.strictEqual( messages, 20 );
			assert.ok( scene.children[ 30 ]._zLayerOffset > 0, 'Settled without a message' );

		} );

		QUnit.test( 'Small things keep their order', ( assert ) => {

			const dial = createPlane( 'dial', 0.02, 6e-6 );
			const part = createPlane( 'part', 0.01 );
			createRun( new Scene().add( dial, part ) )();

			assert.deepEqual( getOffsets( dial, part ), [ 0.5, 0 ], 'The larger one is really in front' );

		} );

		QUnit.test( 'Moved, hidden and removed objects', ( assert ) => {

			const wall = createPlane( 'wall', 4 );
			const poster = createPlane( 'poster', 1, 1 );
			const scene = new Scene().add( wall, poster );
			const run = createRun( scene );

			run();
			assert.strictEqual( poster._zLayerOffset, 0, 'Apart' );

			poster.position.z = 0;
			run();
			assert.strictEqual( poster._zLayerOffset, 0.5, 'Moved onto the wall' );

			for ( let i = 0; i < 5; i ++ ) {

				poster.position.x += 0.1;
				run( { frames: 1 } );
				assert.strictEqual( poster._zLayerOffset, 0.5, 'Slides over the wall' );

			}

			poster.position.z = 1;
			run();
			assert.strictEqual( poster._zLayerOffset, 0, 'Moved away' );

			poster.position.z = 0;
			run();
			wall.visible = false;
			run();
			assert.strictEqual( poster._zLayerOffset, 0, 'The wall is hidden' );

			wall.visible = true;
			run();
			assert.strictEqual( poster._zLayerOffset, 0.5, 'The wall is back' );

			scene.remove( wall );
			run();
			assert.strictEqual( poster._zLayerOffset, 0, 'The wall is removed' );

		} );

		QUnit.test( 'Can be turned off', ( assert ) => {

			const poster = createPlane( 'poster', 1 );
			const run = createRun( new Scene().add( createPlane( 'wall', 4 ), poster ) );

			assert.strictEqual( run( { enabled: false } ), '' );
			assert.strictEqual( poster._zLayerOffset, 0 );

			run();
			assert.strictEqual( poster._zLayerOffset, 0.5 );

			run( { enabled: false } );
			assert.strictEqual( poster._zLayerOffset, 0, 'Undone' );

		} );

		QUnit.test( 'Silent where nobody can see it', ( assert ) => {

			const floor = createPlane( 'floor', 4 );
			const crate = new Mesh( new BoxGeometry(), new MeshBasicMaterial() );
			crate.zLayer = 0;
			crate.position.z = 0.5;
			const scene = new Scene().add( floor, crate );

			assert.strictEqual( createRun( scene )(), '', 'A crate stands on the floor' );
			assert.strictEqual( crate._zLayerOffset, 0 );

			const material = new MeshBasicMaterial();
			const a = createPlane( 'a', 2 ), b = createPlane( 'b', 1 );
			a.material = b.material = material;

			assert.strictEqual( createRun( new Scene().add( a, b ) )(), '', 'The same plain material' );
			assert.strictEqual( b._zLayerOffset, 0.5, 'Settled anyway' );

			const twice = createPlane( 'twice', 1 );
			twice.geometry.addGroup( 0, Infinity, 0 );
			twice.geometry.addGroup( 0, Infinity, 1 );
			twice.material = [ material, new MeshBasicMaterial( { transparent: true } ) ];

			assert.strictEqual( createRun( new Scene().add( twice ) )(), '', 'The same triangles with two materials' );

			const waves = new InstancedMesh( new PlaneGeometry(), new MeshBasicMaterial(), 2 );
			waves.zLayer = 0;
			waves.material.positionNode = {};
			waves.setMatrixAt( 0, new Matrix4() );
			waves.setMatrixAt( 1, new Matrix4() );

			assert.strictEqual( createRun( new Scene().add( waves ) )(), '', 'Placed by a shader' );

		} );

		QUnit.test( 'Instances and render bundles', ( assert ) => {

			const wall = createPlane( 'wall', 4 );
			const tiles = new InstancedMesh( new PlaneGeometry(), new MeshBasicMaterial(), 2 );
			tiles.zLayer = 0;
			tiles.setMatrixAt( 0, new Matrix4().makeTranslation( 0, 0, 1 ) );
			tiles.setMatrixAt( 1, new Matrix4().makeTranslation( 0, 0, 2 ) );

			const bundle = new BundleGroup().add( tiles );
			const run = createRun( new Scene().add( wall, new Group().add( bundle ) ) );

			run();
			assert.strictEqual( tiles._zLayerOffset, 0 );
			assert.strictEqual( bundle.version, 0 );

			tiles.setMatrixAt( 1, new Matrix4() );
			tiles.instanceMatrix.needsUpdate = true;
			run();
			assert.strictEqual( tiles._zLayerOffset, 0.5, 'One instance is on the wall' );
			assert.strictEqual( bundle.version, 1, 'The bundle is recorded again' );

			tiles.setMatrixAt( 0, new Matrix4().makeTranslation( 0.5, 0, 0 ) );
			tiles.instanceMatrix.needsUpdate = true;
			tiles.material.transparent = true;
			assert.ok( run().includes( 'its instances 0 and 1 on the same plane' ), 'Cannot be settled' );

		} );

		for ( const backend of [ 'webgpu', 'webgl' ] ) {

			QUnit.test( `Door frame on the plane of a wall (${ backend })`, async ( assert ) => {

				const renderer = await getSharedRenderer( backend );

				if ( renderer === null ) {

					assert.ok( true, `SKIPPED: "${ backend }" backend is not available in this environment.` );
					return;

				}

				const size = 64;
				const target = new RenderTarget( size, size );
				target.texture.colorSpace = LinearSRGBColorSpace;

				const camera = new PerspectiveCamera( 50, 1, 0.1, 100 );
				const scene = new Scene();
				const pivot = new Group();
				pivot.rotation.set( 0.4, 0.7, 0.2 );
				scene.add( pivot );

				const wall = new Mesh( new BoxGeometry( 40, 40, 1 ), new MeshBasicMaterial( { color: 0xff0000 } ) );
				const frame = new Mesh( new BoxGeometry( 30, 30, 2, 7, 7 ), new MeshBasicMaterial( { color: 0x00ff00 } ) );
				wall.position.z = - 0.5;
				frame.position.z = - 1;
				pivot.add( frame, wall );
				pivot.zLayer = 0;

				const countRed = async () => {

					renderer.setRenderTarget( target );
					renderer.render( scene, camera );
					renderer.setRenderTarget( null );

					const pixels = await renderer.readRenderTargetPixelsAsync( target, 0, 0, size, size );
					let red = 0;
					for ( let i = 0; i < size * size; i ++ ) if ( pixels[ i * 4 ] > 0 ) red ++;
					return red;

				};

				const previousTarget = renderer.getRenderTarget();
				const previousConsole = getConsoleFunction();
				setConsoleFunction( () => {} );

				try {

					renderer.settleFights = false;

					let red = 0;

					for ( let i = 0; i < 5; i ++ ) {

						camera.position.set( i * 0.01, i * 0.006, 5 );
						red += await countRed();

					}

					assert.ok( red > 0, 'Fights without it' );

					renderer.settleFights = true;
					await new Promise( requestAnimationFrame );

					for ( let i = 0; i < 5; i ++ ) {

						camera.position.set( i * 0.01, i * 0.006, 5 );
						assert.strictEqual( await countRed(), 0, `Only the frame, view ${ i }` );

					}

				} finally {

					renderer.settleFights = true;
					renderer.setRenderTarget( previousTarget );
					setConsoleFunction( previousConsole );
					target.dispose();

				}

			} );

		}

	} );

} );
