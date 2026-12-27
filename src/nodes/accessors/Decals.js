import { nthDecal } from '../../objects/Decal.js';
import { Color } from '../../math/Color.js';
import { Matrix4 } from '../../math/Matrix4.js';
import { Vector3 } from '../../math/Vector3.js';
import { uniform } from '../core/UniformNode.js';
import { diffuseColor } from '../core/PropertyNode.js';
import { all, mix } from '../math/MathNode.js';
import { vec3, vec4 } from '../tsl/TSLBase.js';
import { texture } from './TextureNode.js';
import { positionGeometry } from './Position.js';
import { normalGeometry } from './Normal.js';

/**
 * Mixes the visible decals of the built object into `diffuseColor.rgb`.
 *
 * The built shader is shared by all objects with the same cache key, so everything
 * but the map (which is part of the key) is read from the rendered object.
 *
 * @private
 * @param {NodeBuilder} builder - The current node builder.
 */
export function setupDecals( builder ) {

	const { object, geometry } = builder;

	let decal;

	// shortcut: one texture unit per mapped decal, pack them into an atlas when a surface needs more than about eight.
	for ( let i = 0; ( decal = nthDecal( object, i ) ) !== null; i ++ ) {

		const inverseMatrix = uniform( new Matrix4() ).onObjectUpdate( ( { object }, self ) => self.value.copy( nthDecal( object, i ).matrix ).invert() );
		const color = uniform( new Color() ).onObjectUpdate( ( { object }, self ) => self.value.copy( nthDecal( object, i ).color ) );
		const opacity = uniform( 1 ).onObjectUpdate( ( { object } ) => nthDecal( object, i ).opacity );

		const position = inverseMatrix.mul( vec4( positionGeometry, 1 ) );
		const p = position.xyz;

		// a decal scaled to zero has no inverse, the matrix is all zeros then
		let inside = all( p.abs().lessThanEqual( vec3( 0.5 ) ) ).and( position.w.greaterThan( 0 ) );

		if ( geometry.hasAttribute( 'normal' ) ) {

			const axis = uniform( new Vector3() ).onObjectUpdate( ( { object }, self ) => self.value.setFromMatrixColumn( nthDecal( object, i ).matrix, 2 ) );

			inside = inside.and( normalGeometry.dot( axis ).greaterThan( 0 ) );

		}

		const texel = decal.map !== null ? texture( decal.map, p.xy.add( 0.5 ) ) : vec4( 1 );

		diffuseColor.rgb.assign( mix( diffuseColor.rgb, color.mul( texel.rgb ), opacity.mul( texel.a ).mul( inside.toFloat() ) ) );

	}

}
