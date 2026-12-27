import { reflector } from '../../../../../src/nodes/utils/ReflectorNode.js';
import { PerspectiveCamera } from '../../../../../src/cameras/PerspectiveCamera.js';
import { OrthographicCamera } from '../../../../../src/cameras/OrthographicCamera.js';
import { Scene } from '../../../../../src/scenes/Scene.js';
import { Vector4 } from '../../../../../src/math/Vector4.js';
import { WebGLCoordinateSystem, WebGPUCoordinateSystem } from '../../../../../src/constants.js';

export default QUnit.module( 'Nodes', () => {

	QUnit.module( 'Utils', () => {

		QUnit.module( 'ReflectorNode', () => {

			QUnit.test( 'oblique near plane with reversed depth', ( assert ) => {

				const cameras = [
					() => new PerspectiveCamera( 50, 1, 0.1, 100 ),
					() => new OrthographicCamera( - 3, 3, 3, - 3, 0.1, 100 )
				];

				for ( const coordinateSystem of [ WebGPUCoordinateSystem, WebGLCoordinateSystem ] ) for ( const createCamera of cameras ) {

					const camera = createCamera();
					camera.coordinateSystem = coordinateSystem;
					camera._reversedDepth = true;
					camera.updateProjectionMatrix();
					camera.position.set( 0, 2, 5 );
					camera.lookAt( 0, 0, 0 );
					camera.updateMatrixWorld();

					// only what updateBefore() touches
					const renderer = new Proxy( { coordinateSystem, reversedDepthBuffer: true }, {
						get: ( target, key ) => key in target ? target[ key ] : () => {}
					} );

					const node = reflector();
					node.target.rotateX( - Math.PI / 2 ); // mirror in the y = 0 plane
					node.target.updateMatrixWorld();

					const base = node.reflector;
					base.updateBefore( { scene: new Scene(), camera, renderer, material: {} } );

					const virtualCamera = base.getVirtualCamera( camera );

					const depth = ( x, y, z ) => {

						const p = new Vector4( x, y, z, 1 ).applyMatrix4( virtualCamera.matrixWorldInverse ).applyMatrix4( virtualCamera.projectionMatrix );
						return p.z / p.w;

					};

					assert.true( virtualCamera.reversedDepth, 'the renderer must not rebuild the projection matrix' );
					assert.ok( Math.abs( depth( 0, 0, 0 ) - 1 ) < 1e-6, 'mirror plane is at the near value' );
					assert.ok( Math.abs( depth( 1, 0, - 3 ) - 1 ) < 1e-6, 'mirror plane is at the near value off axis' );
					assert.ok( depth( 0, 0.5, - 1 ) > 0 && depth( 0, 0.5, - 1 ) < 1, 'in front of the mirror is visible' );
					assert.ok( depth( 0, - 0.5, 0 ) > 1, 'behind the mirror is clipped' );

					// the far corners of the original frustum must not be cut by the tilted far plane
					const inverse = virtualCamera.matrixWorld.clone().multiply( camera.projectionMatrixInverse );

					for ( const [ x, y ] of [[ - 1, - 1 ], [ - 1, 1 ], [ 1, - 1 ], [ 1, 1 ]] ) {

						const corner = new Vector4( x, y, 0, 1 ).applyMatrix4( inverse );
						corner.divideScalar( corner.w );

						// corners behind the mirror are clipped by the near plane anyway
						if ( corner.y > 0 ) assert.ok( depth( corner.x, corner.y, corner.z ) > - 1e-6, 'far corner is inside' );

					}

				}

			} );

		} );

	} );

} );
