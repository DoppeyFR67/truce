import { getZLayer } from '../../core/Object3D.js';
import { uniform } from '../core/UniformNode.js';
import { vec4 } from '../tsl/TSLBase.js';
import { cameraProjectionMatrix } from './Camera.js';

// The part of the distance between two layers. Half of it is the smallest value without a wrong pixel
// at 512 pixels, a field of view of 50 degrees and up to 85 degrees off the normal, see test/truce/measure.js.
// GPUs snap vertices to a grid of 1/256 pixel, so it depends on the resolution but not on the distance.
const STEP = 0.00028;

/**
 * The part of its distance by which the rendered object is moved towards the camera.
 *
 * @private
 * @type {UniformNode<float>}
 */
const zLayerShift = /*@__PURE__*/ uniform( 0 ).onObjectUpdate( ( { object } ) => getZLayer( object ) * STEP );

/**
 * Whether the depth of the given object has to be shifted when it is drawn with the given material.
 *
 * @private
 * @param {Object3D} object - The 3D object.
 * @param {Material} material - The material.
 * @return {boolean} Whether the depth has to be shifted or not.
 */
export function hasZLayerShift( object, material ) {

	const zLayer = getZLayer( object );

	return zLayer !== null && zLayer !== 0 && material.isShadowPassMaterial !== true;

}

/**
 * Shifts the depth of a clip space position by the layer of the rendered object. The place on the
 * screen does not change.
 *
 * @private
 * @param {Node<vec4>} position - The position in clip space.
 * @return {Node<vec4>} The shifted position.
 */
export function shiftClipSpace( position ) {

	const column = ( i ) => cameraProjectionMatrix.element( i );

	// a point that moves towards a perspective camera changes only the constant part of its clip z, relative to w.
	// an orthographic camera has no distance, so the height of the view is used instead

	const isOrthographic = column( 3 ).element( 3 ).equal( 1 );
	const perDistance = column( 3 ).element( 2 );
	const perViewHeight = column( 2 ).element( 2 ).mul( 2 ).div( column( 1 ).element( 1 ).abs() );

	return position.add( vec4( 0, 0, isOrthographic.select( perViewHeight, perDistance ).mul( zLayerShift ), 0 ) );

}

/**
 * Shifts a view z value like {@link shiftClipSpace}, for perspective cameras.
 *
 * @private
 * @param {Node<float>} viewZ - The view z value.
 * @return {Node<float>} The shifted value.
 */
export function shiftViewZ( viewZ ) {

	return viewZ.div( zLayerShift.add( 1 ) );

}
