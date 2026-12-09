// A satellite view of the Earth, drawn with WebGL: NASA day and night imagery split by the
// real day/night line, drifting clouds and a thin atmosphere. The camera never zooms;
// it only turns the globe so a place faces it.

const CAMERA = 2; // camera distance from the Earth's centre, in Earth radii
const FOCAL = 2.5; // lens length; bigger shows less of the planet
const NORTH = 2; // degrees the view sits north of the chosen place; most cities are northern
const CLEAR_SPOTS = 8; // most places the clouds can part around

const VERTEX = `
attribute vec2 corner;
varying vec2 screen;
void main() {
	screen = corner;
	gl_Position = vec4(corner, 0.0, 1.0);
}`;

const FRAGMENT = `
precision highp float;
varying vec2 screen;
uniform float aspect, focal, camera, drift, fog;
uniform mat3 turn; // camera space to world space
uniform vec3 sun; // world space
uniform vec3 clear[${CLEAR_SPOTS}];
uniform int clearCount;
uniform sampler2D day, night, clouds;
const float PI = 3.14159265;
const vec3 AIR = vec3(0.35, 0.6, 1.0);

// Smooth 3D noise on the sphere itself, so the fog has no seams or stretched poles.
float hash(vec3 p) {
	p = fract(p * 0.3183099 + 0.1) * 17.0;
	return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float noise(vec3 x) {
	vec3 i = floor(x);
	vec3 f = fract(x);
	f = f * f * (3.0 - 2.0 * f);
	return mix(
		mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
		mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
		f.z);
}

float fbm(vec3 p) {
	float sum = 0.0;
	float size = 0.5;
	for (int i = 0; i < 5; i++) {
		sum += size * noise(p);
		p = p * 2.03 + vec3(1.7, 9.2, 3.1);
		size *= 0.5;
	}
	return sum;
}

vec2 lonLat(vec3 w) {
	return vec2(atan(w.x, w.z) / (2.0 * PI) + 0.5, 0.5 - asin(clamp(w.y, -1.0, 1.0)) / PI);
}

void main() {
	vec3 eye = vec3(0.0, 0.0, camera);
	vec3 ray = normalize(vec3(screen.x * aspect, screen.y, -focal));
	float b = dot(eye, ray);
	float hit = b * b - dot(eye, eye) + 1.0;

	// Outside the planet: only the glow of the atmosphere, brighter on the sunlit side.
	if (hit < 0.0) {
		vec3 nearest = eye - ray * b;
		float height = length(nearest) - 1.0;
		float lit = smoothstep(-0.3, 0.4, dot(turn * normalize(nearest), sun));
		float glow = exp(-height * 38.0) * (0.2 + 0.8 * lit);
		gl_FragColor = vec4(AIR * glow, glow);
		return;
	}

	vec3 normal = eye + ray * (-b - sqrt(hit));
	vec3 world = turn * normal;
	vec2 uv = lonLat(world);
	float sunUp = dot(world, sun);
	float light = smoothstep(-0.1, 0.2, sunUp);

	// Thicker cloud everywhere except around live servers and unlocked cities.
	float open = 0.0;
	for (int i = 0; i < ${CLEAR_SPOTS}; i++) {
		if (i >= clearCount) break;
		open = max(open, smoothstep(0.985, 0.998, dot(world, clear[i])));
	}
	float cloud = texture2D(clouds, uv + vec2(drift, 0.0)).r;
	float haze = smoothstep(0.42, 0.78, fbm(world * 3.5 + vec3(drift * 60.0, 0.0, 0.0))) * 0.7;
	cloud = mix(cloud, max(cloud, haze), fog * (1.0 - open));
	cloud *= (1.0 - 0.85 * open) * 0.9;

	vec3 land = texture2D(day, uv).rgb;
	vec3 ground = land * (0.1 + 1.1 * pow(max(sunUp, 0.0), 0.6));
	vec3 cities = texture2D(night, uv).rgb * (1.0 - light) * (1.0 - cloud);

	// Sun glint on the sea.
	float sea = step(land.r * 1.4, land.b) * step(land.g, 0.35);
	vec3 sunHere = sun * turn; // world to camera space
	float glint = pow(max(dot(reflect(-sunHere, normal), -ray), 0.0), 40.0) * sea * light * 0.5;

	vec3 color = mix(cities, ground, light) + glint;
	color = mix(color, mix(vec3(0.03, 0.04, 0.06), vec3(1.0), light), cloud);
	float rim = pow(1.0 - max(dot(normal, -ray), 0.0), 3.0);
	color += AIR * rim * (0.15 + 0.85 * light) * 0.8;
	gl_FragColor = vec4(color, 1.0);
}`;

// Latitude and longitude in degrees to a point on the unit sphere. Longitude 0 faces +z.
export function toWorld(lat, lon) {
	const φ = (lat * Math.PI) / 180;
	const λ = (lon * Math.PI) / 180;
	return [Math.cos(φ) * Math.sin(λ), Math.sin(φ), Math.cos(φ) * Math.cos(λ)];
}

// Where the sun is overhead right now, to about 0.01°.
// Low-precision formula from the Astronomical Almanac; n is days since noon on 1 January 2000 (UTC).
function sunNow(date = new Date()) {
	const r = Math.PI / 180;
	const n = date / 864e5 - 10957.5;
	const meanLon = 280.46 + 0.9856474 * n;
	const anomaly = (357.528 + 0.9856003 * n) * r;
	const eclipticLon = (meanLon + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * r;
	const tilt = (23.439 - 0.0000004 * n) * r;
	const declination = Math.asin(Math.sin(tilt) * Math.sin(eclipticLon)) / r;
	const rightAscension = Math.atan2(Math.cos(tilt) * Math.sin(eclipticLon), Math.cos(eclipticLon)) / r;
	const siderealTime = 280.46061837 + 360.98564736629 * n; // Greenwich, in degrees
	return toWorld(declination, rightAscension - siderealTime);
}

// The turn that brings (lat, lon) to the middle of the view, as rows of a 3 × 3 matrix.
function turnFor({ lat, lon }) {
	const φ = (lat * Math.PI) / 180;
	const λ = (lon * Math.PI) / 180;
	const [sφ, cφ, sλ, cλ] = [Math.sin(φ), Math.cos(φ), Math.sin(λ), Math.cos(λ)];
	return [cλ, 0, -sλ, -sφ * sλ, cφ, -sφ * cλ, cφ * sλ, sφ, cφ * cλ];
}

function loadImage(src) {
	return new Promise((resolve, reject) => {
		const img = new Image();
		img.onload = () => resolve(img);
		img.onerror = reject;
		img.src = src;
	});
}

// Compiles the shader and returns { draw, setTexture }, or null without WebGL.
function renderer(canvas) {
	const gl = canvas.getContext("webgl", { antialias: false });
	if (!gl) return null;

	const program = gl.createProgram();
	for (const [type, source] of [
		[gl.VERTEX_SHADER, VERTEX],
		[gl.FRAGMENT_SHADER, FRAGMENT],
	]) {
		const shader = gl.createShader(type);
		gl.shaderSource(shader, source);
		gl.compileShader(shader);
		if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
		gl.attachShader(program, shader);
	}
	gl.bindAttribLocation(program, 0, "corner");
	gl.linkProgram(program);
	gl.useProgram(program);

	// One rectangle covering the canvas; the shader works out the planet per pixel.
	gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
	gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
	gl.enableVertexAttribArray(0);
	gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

	const u = (name) => gl.getUniformLocation(program, name);
	const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
	const sharp = gl.getExtension("EXT_texture_filter_anisotropic");
	const names = ["day", "night", "clouds"];
	const textures = names.map((name, unit) => {
		const texture = gl.createTexture();
		gl.activeTexture(gl.TEXTURE0 + unit);
		gl.bindTexture(gl.TEXTURE_2D, texture);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([4, 8, 16, 255]));
		gl.uniform1i(u(name), unit);
		return texture;
	});

	return {
		async setTexture(name, src) {
			let image = await loadImage(src);
			// Phones and older GPUs can't hold 8192-pixel textures, so halve them first.
			if (image.width > maxSize || (image.width > 4096 && matchMedia("(max-width: 760px)").matches)) {
				const small = document.createElement("canvas");
				small.width = image.width / 2;
				small.height = image.height / 2;
				small.getContext("2d").drawImage(image, 0, 0, small.width, small.height);
				image = small;
			}
			const unit = names.indexOf(name);
			gl.activeTexture(gl.TEXTURE0 + unit);
			gl.bindTexture(gl.TEXTURE_2D, textures[unit]);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
			gl.generateMipmap(gl.TEXTURE_2D);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
			if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 8);
		},
		draw({ view, drift, fog, clear }) {
			gl.viewport(0, 0, canvas.width, canvas.height);
			gl.uniform1f(u("aspect"), canvas.width / canvas.height);
			gl.uniform1f(u("focal"), FOCAL);
			gl.uniform1f(u("camera"), CAMERA);
			gl.uniform1f(u("drift"), drift);
			gl.uniform1f(u("fog"), fog);
			gl.uniformMatrix3fv(u("turn"), false, turnFor(view));
			gl.uniform3fv(u("sun"), sunNow());
			const spots = new Float32Array(CLEAR_SPOTS * 3);
			clear.slice(0, CLEAR_SPOTS).forEach((p, i) => spots.set(toWorld(p.lat, p.lon), i * 3));
			gl.uniform3fv(u("clear"), spots);
			gl.uniform1i(u("clearCount"), Math.min(clear.length, CLEAR_SPOTS));
			gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
		},
	};
}

// still: no drifting clouds and no flights, for people who prefer reduced motion.
// onDraw runs after every redraw, so pins and routes can follow the planet.
export function createGlobe(canvas, { center, still = false, onDraw = () => {} }) {
	const gl = renderer(canvas);
	let view = { lat: center.lat + NORTH, lon: center.lon };
	let flight = null;
	let clear = [];
	let fog = 1;
	let running = false;
	let lastFrame = 0;
	const started = performance.now();

	function draw() {
		const drift = still ? 0 : (performance.now() - started) / 9e6;
		gl?.draw({ view, drift, fog, clear });
		onDraw();
	}

	// Flights draw every frame. Otherwise redraw a few times a second so the clouds drift.
	function tick(now) {
		if (!running) return;
		if (flight) {
			const t = Math.min(1, (now - flight.start) / flight.duration);
			const ease = t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
			view = { lat: flight.from.lat + flight.dLat * ease, lon: flight.from.lon + flight.dLon * ease };
			if (t === 1) flight = null;
			draw();
			lastFrame = now;
		} else if (!still && now - lastFrame > 120) {
			draw();
			lastFrame = now;
		}
		requestAnimationFrame(tick);
	}

	function resize() {
		const ratio = Math.min(devicePixelRatio || 1, 2);
		canvas.width = Math.round(canvas.clientWidth * ratio);
		canvas.height = Math.round(canvas.clientHeight * ratio);
		draw();
	}
	new ResizeObserver(resize).observe(canvas);
	resize();

	return {
		webgl: Boolean(gl),
		async load(images) {
			if (!gl) return;
			await Promise.all(Object.entries(images).map(([name, src]) => gl.setTexture(name, src)));
			draw();
		},
		setClear(places, amount = 1) {
			clear = places;
			fog = amount;
			draw();
		},
		flyTo(place) {
			const lat = place.lat + NORTH;
			const lon = place.lon;
			const dLon = ((((lon - view.lon) % 360) + 540) % 360) - 180;
			if (still) {
				view = { lat, lon };
				draw();
			} else {
				flight = { from: { ...view }, dLat: lat - view.lat, dLon, start: performance.now(), duration: 1600 };
			}
		},
		run(on) {
			if (on === running) return;
			running = on;
			if (on) requestAnimationFrame(tick);
		},
		// Position of a place on the canvas in CSS pixels, and whether the planet hides it.
		project(lat, lon, height = 0) {
			const m = turnFor(view);
			const [x, y, z] = toWorld(lat, lon).map((v) => v * (1 + height));
			const p = [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];
			// Hidden if the line from the camera to the point passes through the planet.
			const d = [p[0], p[1], p[2] - CAMERA];
			const t = (CAMERA * d[2] * -1) / (d[0] ** 2 + d[1] ** 2 + d[2] ** 2);
			const closest = t > 0 && t < 1 - 1e-6 ? d[0] ** 2 * t * t + d[1] ** 2 * t * t + (CAMERA + d[2] * t) ** 2 : 2;
			const half = canvas.clientHeight / 2;
			const scale = (FOCAL * half) / (CAMERA - p[2]);
			return { x: canvas.clientWidth / 2 + p[0] * scale, y: half - p[1] * scale, visible: closest >= 1 };
		},
	};
}
