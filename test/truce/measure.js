// Usage: node test/truce/measure.js <folder of an unmodified three.js build>
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import puppeteer from 'puppeteer';

const here = import.meta.dirname;
if ( ! process.argv[ 2 ] ) throw new Error( 'Pass the folder of an unmodified three.js build to compare against' );

const roots = { truce: resolve( here, '../../build' ), three: resolve( process.argv[ 2 ] ) };

const server = http.createServer( async ( request, response ) => {

	const [ , root, file ] = request.url.match( /^\/(truce|three)\/([\w.]+)$/ ) ?? [];

	try {

		const body = await readFile( root ? join( roots[ root ], file ) : join( here, 'page.html' ) );
		response.writeHead( 200, { 'content-type': root ? 'text/javascript' : 'text/html' } ).end( body );

	} catch {

		response.writeHead( 404 ).end();

	}

} );

await new Promise( ( done ) => server.listen( 0, '127.0.0.1', done ) );

// One browser per section, because a tab in the background gets no animation frames.
async function section( run ) {

	const browser = await puppeteer.launch( { headless: true, args: [ '--enable-unsafe-webgpu', '--use-angle=metal' ] } );

	try {

		return await run( ( input ) => measure( browser, input ) );

	} finally {

		await browser.close();

	}

}

async function measure( browser, input ) {

	const page = await browser.newPage();
	const messages = new Set();
	page.on( 'pageerror', ( error ) => messages.add( error.message ) );
	page.on( 'console', ( message ) => [ 'error', 'warn' ].includes( message.type() ) && messages.add( message.text() ) );
	await page.goto( `http://127.0.0.1:${ server.address().port }/` );
	await page.waitForFunction( 'window.ready', { timeout: 15000 } );

	try {

		return { ...await page.evaluate( ( input ) => window.measure( input ), input ), messages: [ ...messages ].join( ' | ' ).slice( 0, 100 ) };

	} catch ( error ) {

		return { failed: [ error.message.split( '\n' )[ 0 ], ...messages ].join( ' | ' ).slice( 0, 400 ) };

	} finally {

		await page.close();

	}

}

const percent = ( value ) => ( value * 100 ).toFixed( 2 ) + ' %';
const backends = [[ 'webgpu', false ], [ 'webgl2', true ]];

const compare = ( title, cases ) => section( async ( measure ) => {

	const rows = {};

	for ( const [ label, input ] of cases ) for ( const [ backend, forceWebGL ] of backends ) {

		const row = rows[ `${ label } (${ backend })` ] = {};

		for ( const build of [ 'three', 'truce' ] ) {

			const { failed, wrong, flicker, messages } = await measure( { build, ...input, options: { ...input.options, forceWebGL } } );
			row[ build ] = failed ?? `${ percent( wrong ) } wrong, ${ percent( flicker ) } flicker${ messages && ' ! ' + messages }`;

		}

	}

	return [ title, rows ];

} );

// The smallest gap in metres, in powers of ten, at which no pixel shows the wrong surface.
const envelope = ( near ) => section( async ( measure ) => {

	const rows = {};

	for ( const distance of [ 10, 1000, 100000 ] ) for ( const build of [ 'three', 'truce' ] ) {

		let safe = 'none';

		for ( let gap = distance / 10; gap >= distance * 1e-7; gap /= 10 ) {

			const { failed, wrong } = await measure( { build, scene: 'far', params: { distance, gap, near, far: 1e6 }, frames: 3 } );
			if ( failed ) throw new Error( failed );
			if ( wrong > 0 ) break;
			safe = Number( gap.toPrecision( 1 ) );

		}

		( rows[ `${ distance } m away` ] ??= {} )[ build ] = safe;

	}

	return [ `Smallest safe gap in metres, near = ${ near }, far = 1e6, webgpu`, rows ];

} );

const sections = await Promise.all( [
	compare( 'Two planes 1 m apart, 20 km away', [
		[ 'canvas', { scene: 'far' } ],
		[ 'canvas, antialias', { scene: 'far', options: { antialias: true } } ],
		[ 'canvas, linear output', { scene: 'far', linear: true } ],
		[ 'own DepthTexture', { scene: 'far', via: 'target' } ],
		[ 'pass()', { scene: 'far', via: 'pass' } ]
	] ),
	compare( 'The same without EXT_clip_control', [
		[ 'canvas', { scene: 'far', clipControl: false } ],
		[ 'canvas, linear output', { scene: 'far', linear: true, clipControl: false } ],
		[ 'own DepthTexture', { scene: 'far', via: 'target', clipControl: false } ],
		[ 'pass()', { scene: 'far', via: 'pass', clipControl: false } ]
	] ),
	compare( 'Poster exactly on a wall', [
		[ 'two meshes', { scene: 'touching' } ],
		[ 'two meshes, settleFights = false', { scene: 'touching', settle: false } ],
		[ 'two meshes, polygonOffset', { scene: 'touching', params: { offset: true } } ],
		[ 'two meshes, polygonOffset, 1 km', { scene: 'touching', params: { offset: true, distance: 1000 } } ]
	] ),
	compare( 'Door frame that ends exactly on the plane of a wall', [
		[ 'settleFights = false', { scene: 'door', settle: false } ],
		[ 'as it is', { scene: 'door' } ],
		[ '1 km', { scene: 'door', params: { distance: 1000 } } ],
		[ '85 degrees off the normal', { scene: 'door', params: { angle: 85 } } ],
		[ '85 degrees, no EXT_clip_control', { scene: 'door', params: { angle: 85 }, clipControl: false } ]
	] ),
	compare( 'The same poster with zLayer = 1, which three.js does not have', [
		[ 'ending exactly at the wall edge', { scene: 'touching', params: { zLayer: 1 } } ],
		[ '2 % larger than the wall', { scene: 'touching', params: { zLayer: 1, oversize: 1.02 } } ],
		[ '2 % larger, 1 km', { scene: 'touching', params: { zLayer: 1, oversize: 1.02, distance: 1000 } } ],
		[ '2 % larger, 85 degrees off the normal', { scene: 'touching', params: { zLayer: 1, oversize: 1.02, angle: 85 } } ],
		[ '2 % larger, 85 degrees, no EXT_clip_control', { scene: 'touching', params: { zLayer: 1, oversize: 1.02, angle: 85 }, clipControl: false } ],
		[ 'layer 0, 1 mm in front of a wall of layer 1', { scene: 'touching', params: { wallLayer: 1, gap: 0.001, angle: 0 } } ]
	] ),
	compare( 'The same poster as a Decal, which three.js does not have', [
		[ 'decal', { scene: 'decal' } ],
		[ 'decal ending exactly at the wall edge, antialias', { scene: 'decal', options: { antialias: true } } ],
		[ 'decal 2 % larger than the wall, antialias', { scene: 'decal', options: { antialias: true }, params: { oversize: 1.02 } } ],
		[ 'decal, 1 km', { scene: 'decal', params: { distance: 1000 } } ]
	] ),
	envelope( 0.1 ),
	envelope( 0.001 )
] ).finally( () => server.close() );

for ( const [ title, rows ] of sections ) {

	console.log( `\n${ title }` );
	console.table( rows );

}
