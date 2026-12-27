import { arrayMin, arrayMax, getTypedArray, toNormalizedProjectionMatrix, toReversedProjectionMatrix } from '../../../src/utils.js';
import { Matrix4 } from '../../../src/math/Matrix4.js';
import { Vector3 } from '../../../src/math/Vector3.js';
import { WebGLCoordinateSystem, WebGPUCoordinateSystem } from '../../../src/constants.js';

QUnit.module( 'utils', () => {

	QUnit.test( 'arrayMin', ( assert ) => {

		assert.equal( arrayMin( [] ), Infinity, 'Empty array return positive infinity' );
		assert.equal( arrayMin( [ 5 ] ), 5, 'Single valued array should return the unique value as minimum' );
		assert.equal( arrayMin( [ 1, 5, 10 ] ), 1, 'The array [ 1, 5, 10 ] return 1' );
		assert.equal( arrayMin( [ 5, 1, 10 ] ), 1, 'The array [ 5, 1, 10 ] return 1' );
		assert.equal( arrayMin( [ 10, 5, 1 ] ), 1, 'The array [ 10, 5, 1 ] return 1' );
		assert.equal( arrayMax( [ - 0, 0 ] ), - 0, 'The array [ - 0, 0 ] return -0' );
		assert.equal( arrayMin( [ - Infinity, 0, Infinity ] ), - Infinity, 'The array [ - Infinity, 0, Infinity ] return -Infinity' );

	} );

	QUnit.test( 'arrayMax', ( assert ) => {

		assert.equal( arrayMax( [] ), - Infinity, 'Empty array return negative infinity' );
		assert.equal( arrayMax( [ 5 ] ), 5, 'Single valued array should return the unique value as maximum' );
		assert.equal( arrayMax( [ 10, 5, 1 ] ), 10, 'The array [ 10, 5, 1 ] return 10' );
		assert.equal( arrayMax( [ 1, 10, 5 ] ), 10, 'The array [ 1, 10, 5 ] return 10' );
		assert.equal( arrayMax( [ 1, 5, 10 ] ), 10, 'The array [ 1, 5, 10 ] return 10' );
		assert.equal( arrayMax( [ - 0, 0 ] ), 0, 'The array [ - 0, 0 ] return 0' );
		assert.equal( arrayMax( [ - Infinity, 0, Infinity ] ), Infinity, 'The array [ - Infinity, 0, Infinity ] return Infinity' );

	} );


	// XRManager converts the standard matrices of the runtime this way.
	QUnit.test( 'reversing an XR projection matrix', ( assert ) => {

		// asymmetric frustum, as for one eye
		const frustum = [ - 0.12, 0.09, 0.11, - 0.08, 0.1, 1000 ];
		const expected = new Matrix4().makePerspective( ...frustum, WebGPUCoordinateSystem, true ).elements;

		for ( const coordinateSystem of [ WebGLCoordinateSystem, WebGPUCoordinateSystem ] ) {

			const standard = new Matrix4().makePerspective( ...frustum, coordinateSystem ).elements;
			const matrix = new Matrix4().fromArray( new Float32Array( standard ) );

			if ( coordinateSystem === WebGLCoordinateSystem ) toNormalizedProjectionMatrix( matrix );
			toReversedProjectionMatrix( matrix );

			assert.ok( matrix.elements.every( ( value, i ) => Math.abs( value - expected[ i ] ) < 1e-6 ), 'equals the reversed matrix' );
			assert.ok( Math.abs( new Vector3( 0, 0, - 0.1 ).applyMatrix4( matrix ).z - 1 ) < 1e-6, 'near maps to 1' );
			assert.ok( Math.abs( new Vector3( 0, 0, - 1000 ).applyMatrix4( matrix ).z ) < 1e-6, 'far maps to 0' );

		}

	} );

	QUnit.test( 'getTypedArray', ( assert ) => {

		assert.ok( getTypedArray( 'Int8Array', new ArrayBuffer() ) instanceof Int8Array, 'Int8Array' );
		assert.ok( getTypedArray( 'Uint8Array', new ArrayBuffer() ) instanceof Uint8Array, 'Uint8Array' );
		assert.ok( getTypedArray( 'Uint8ClampedArray', new ArrayBuffer() ) instanceof Uint8ClampedArray, 'Uint8ClampedArray' );
		assert.ok( getTypedArray( 'Int16Array', new ArrayBuffer() ) instanceof Int16Array, 'Int16Array' );
		assert.ok( getTypedArray( 'Uint16Array', new ArrayBuffer() ) instanceof Uint16Array, 'Uint16Array' );
		assert.ok( getTypedArray( 'Int32Array', new ArrayBuffer() ) instanceof Int32Array, 'Int32Array' );
		assert.ok( getTypedArray( 'Uint32Array', new ArrayBuffer() ) instanceof Uint32Array, 'Uint32Array' );
		assert.ok( getTypedArray( 'Float32Array', new ArrayBuffer() ) instanceof Float32Array, 'Float32Array' );
		assert.ok( getTypedArray( 'Float64Array', new ArrayBuffer() ) instanceof Float64Array, 'Float64Array' );

	} );

} );
