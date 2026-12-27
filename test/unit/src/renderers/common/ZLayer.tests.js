import {
	BoxGeometry, CubeCamera, DirectionalLight, Group, LinearSRGBColorSpace, Line, LineBasicMaterial, Mesh, MeshBasicMaterial,
	MeshLambertMaterial, OrthographicCamera, PlaneGeometry, Points, PointsMaterial, RenderTarget, Scene, Sprite, SpriteMaterial
} from '../../../../../src/Three.Core.js';
import { BundleGroup, CubeRenderTarget, PMREMGenerator, RenderPipeline } from 'three/webgpu';
import { pass } from 'three/tsl';
import { getSharedRenderer } from '../../nodes/tsl/gpu-test-utils.js';

const GREEN = [ 0, 255, 0 ];

const plane = new PlaneGeometry( 2, 2 );

function createMesh( name, color, zLayer = null ) {

	const mesh = new Mesh( plane, new MeshBasicMaterial( { color } ) );
	mesh.name = name;
	mesh.zLayer = zLayer;
	return mesh;

}

// Draws into 16 x 16 pixels, which a surface of 2 x 2 units at the origin fills.
function createSetup( renderer ) {

	const scene = new Scene();
	const camera = new OrthographicCamera( - 1, 1, 1, - 1, 0.1, 10 );
	camera.position.z = 5;
	const target = new RenderTarget( 16, 16 );
	target.texture.colorSpace = LinearSRGBColorSpace;

	async function getColor( draw = () => renderer.render( scene, camera ) ) {

		const previousTarget = renderer.getRenderTarget();
		renderer.setRenderTarget( target );

		try {

			draw();

		} finally {

			renderer.setRenderTarget( previousTarget );

		}

		const pixel = await renderer.readRenderTargetPixelsAsync( target, 8, 8, 1, 1 );
		return Array.from( pixel.slice( 0, 3 ) );

	}

	return { scene, camera, target, getColor };

}

function getMessage( run ) {

	try {

		run();

	} catch ( e ) {

		return e.message;

	}

	return '';

}

export default QUnit.module( 'Renderers', () => {

	QUnit.module( 'ZLayer', () => {

		for ( const backend of [ 'webgpu', 'webgl' ] ) {

			function layerTest( name, run ) {

				QUnit.test( `${ name } (${ backend })`, async ( assert ) => {

					const renderer = await getSharedRenderer( backend );

					if ( renderer === null ) {

						assert.ok( true, `SKIPPED: "${ backend }" backend is not available in this environment.` );
						return;

					}

					const setup = createSetup( renderer );

					try {

						await run( assert, renderer, setup );

					} finally {

						setup.target.dispose();

					}

				} );

			}

			layerTest( 'Lists every object without a layer', async ( assert, renderer, { scene, camera } ) => {

				const room = new Group();
				room.name = 'room';
				scene.add( room );
				scene.zLayer = 0;

				const hidden = createMesh( 'hidden', 0xff0000 );
				hidden.visible = false;

				const unseen = createMesh( 'unseen', 0xff0000 );
				unseen.layers.set( 3 );

				const outside = createMesh( 'outside', 0xff0000 );
				outside.position.x = 1000;

				room.add( createMesh( 'wall', 0xff0000, 0 ), createMesh( 'poster', 0xff0000 ), hidden, unseen );
				room.children[ 0 ].add( createMesh( 'inherits', 0xff0000 ) );
				scene.add( outside, new Line( plane, new LineBasicMaterial() ), new Points( plane, new PointsMaterial() ), new Sprite( new SpriteMaterial() ) );

				const calls = renderer.info.render.drawCalls;
				const programs = renderer.info.memory.programs;
				const message = getMessage( () => renderer.render( scene, camera ) );

				assert.deepEqual( message.split( '\n' ).slice( 0, - 1 ), [
					'THREE.WebGPURenderer: 5 objects have no zLayer, so nothing was drawn:',
					'- Mesh "poster" in Group "room"',
					'- Mesh "outside" in Scene',
					'- Line with a PlaneGeometry, children[ 2 ] in Scene',
					'- Points with a PlaneGeometry, children[ 3 ] in Scene',
					'- Sprite with a BufferGeometry, children[ 4 ] in Scene'
				] );
				assert.ok( message.includes( 'object.zLayer = 0' ), 'Tells the fix' );
				assert.strictEqual( renderer.info.render.drawCalls, calls, 'Nothing was drawn' );
				assert.strictEqual( renderer.info.memory.programs, programs, 'Nothing was compiled' );

				assert.ok( getMessage( () => renderer.render( room.children[ 1 ], camera ) ).includes( '1 object has no zLayer' ), 'An object without a scene' );

			} );

			layerTest( 'Lists at most 20 objects', async ( assert, renderer, { scene, camera } ) => {

				for ( let i = 0; i < 23; i ++ ) scene.add( createMesh( `mesh ${ i }`, 0xff0000 ) );

				const lines = getMessage( () => renderer.render( scene, camera ) ).split( '\n' );

				assert.strictEqual( lines.length, 23, 'A head line, 20 objects, the rest and the fix' );
				assert.strictEqual( lines[ 21 ], '- and 3 more' );

			} );

			layerTest( 'Refuses values that are no finite number', async ( assert, renderer, { scene, camera } ) => {

				const group = new Group();
				const mesh = createMesh( 'mesh', 0xff0000 );
				group.zLayer = 0;
				scene.add( group.add( mesh ) );

				for ( const zLayer of [ '1', NaN, Infinity, undefined ] ) {

					mesh.zLayer = zLayer;
					assert.ok( getMessage( () => renderer.render( scene, camera ) ).includes( 'is not a finite number' ), String( zLayer ) );

				}

			} );

			layerTest( 'Draws correctly after the layer was set', async ( assert, renderer, { scene, camera, getColor } ) => {

				const mesh = createMesh( 'mesh', 0x00ff00 );
				const bundle = new BundleGroup();
				scene.add( bundle.add( mesh ) );

				await assert.rejects( getColor(), /no zLayer/ );
				await assert.rejects( renderer.compileAsync( scene, camera ), /1 object has no zLayer.*\n- Mesh "mesh" in BundleGroup/ );

				mesh.zLayer = 0;
				await renderer.compileAsync( scene, camera );
				assert.deepEqual( await getColor(), GREEN );
				assert.strictEqual( renderer.getRenderTarget(), null, 'The render target is restored' );

			} );

			layerTest( 'A pass throws at the end and draws correctly afterwards', async ( assert, renderer, { scene, camera, getColor } ) => {

				const mesh = createMesh( 'mesh', 0x00ff00 );
				const overlay = new Scene().add( createMesh( 'overlay', 0x000000 ) );
				scene.add( mesh );

				const state = () => [ renderer.toneMapping, renderer.outputColorSpace, renderer.getMRT(), renderer.autoClear, renderer.xr.enabled, scene.name, scene.overrideMaterial ];
				const before = state();
				const pipeline = new RenderPipeline( renderer, pass( scene, camera ).add( pass( overlay, camera ) ) );

				await assert.rejects( getColor( () => pipeline.render() ), /2 objects have no zLayer.*\n- Mesh "\w+".*\n- Mesh "\w+"/ );
				assert.deepEqual( state(), before, 'The state is restored' );

				mesh.zLayer = overlay.children[ 0 ].zLayer = 0;
				assert.deepEqual( await getColor( () => pipeline.render() ), GREEN );

				pipeline.dispose();

			} );

			layerTest( 'Objects that only a shadow camera sees', async ( assert, renderer, { scene, getColor } ) => {

				const floor = new Mesh( new PlaneGeometry( 2, 2 ), new MeshLambertMaterial( { color: 0x00ff00 } ) );
				floor.receiveShadow = true;
				floor.zLayer = 0;

				const caster = new Mesh( new BoxGeometry( 0.1, 0.1, 0.1 ), new MeshBasicMaterial() );
				caster.name = 'caster';
				caster.castShadow = true;
				caster.position.set( 0.8, 0.8, 0.5 );
				caster.layers.set( 1 );

				const light = new DirectionalLight( 0xffffff, 2 * Math.PI );
				light.position.z = 5;
				light.castShadow = true;
				light.shadow.camera.layers.enable( 1 );

				scene.add( floor, caster, light );

				const { enabled } = renderer.shadowMap;
				renderer.shadowMap.enabled = true;

				try {

					await assert.rejects( getColor(), /1 object has no zLayer.*\n- Mesh "caster"/ );
					assert.strictEqual( scene.overrideMaterial, null, 'The scene is restored' );

					caster.zLayer = 0;
					assert.deepEqual( await getColor(), GREEN );

				} finally {

					renderer.shadowMap.enabled = enabled;
					light.dispose();

				}

			} );

			layerTest( 'Cube cameras and environment maps restore the renderer', async ( assert, renderer, { scene, getColor } ) => {

				const mesh = createMesh( 'mesh', 0x00ff00 );
				scene.add( mesh );

				const cubeTarget = new CubeRenderTarget( 16 );
				const generator = new PMREMGenerator( renderer );

				assert.throws( () => new CubeCamera( 0.1, 10, cubeTarget ).update( renderer, scene ), /no zLayer/ );
				assert.throws( () => generator.fromScene( scene, 0.1 ), /no zLayer/ );
				assert.strictEqual( renderer.getRenderTarget(), null, 'Render target' );
				assert.strictEqual( scene.background, null, 'Background' );

				mesh.zLayer = 0;
				assert.deepEqual( await getColor(), GREEN );

				cubeTarget.dispose();
				generator.dispose();

			} );

		}

	} );

} );
