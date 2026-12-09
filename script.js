import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';

// Scene setup
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a0a0a);

const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 1000);
camera.position.set(0, 0, 50);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
// three r152+ defaults to the sRGB output color space already.
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.2;
document.getElementById('canvas-container').appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.05;
controls.enableZoom = true;
controls.enablePan = true;
controls.enabled = true;

// Lights
const ambientLight = new THREE.AmbientLight(0xffffff, 0.3);
scene.add(ambientLight);

const directionalLight = new THREE.DirectionalLight(0xffffff, 2.5);
directionalLight.position.set(10, 10, 10);
scene.add(directionalLight);

const fillLight = new THREE.DirectionalLight(0xffffff, 0.5);
fillLight.position.set(-10, 0, -10);
scene.add(fillLight);

const backLight = new THREE.DirectionalLight(0xffffff, 0.4);
backLight.position.set(0, 10, -10);
scene.add(backLight);

// State
let currentModel = null;
let sensorEnabled = false;
let sensorMode = 'gyro'; // 'gyro' or 'absolute'
let activeSensor = null;
// Re-entrancy guard: toggling or switching modes while a sensor start is
// still pending would stop the in-flight sensor and leak its promise.
let sensorBusy = false;

// Gyroscope integration state
let lastGyroTimestamp = null;

// Model orientation. Gyroscope readings are integrated into
// currentQuaternion; the absolute sensor reports targetQuaternion, toward
// which currentQuaternion is smoothed each frame.
const targetQuaternion = new THREE.Quaternion();
const currentQuaternion = new THREE.Quaternion();
const gyroDeltaEuler = new THREE.Euler();
const gyroDeltaQuaternion = new THREE.Quaternion();
const absoluteDisplayEuler = new THREE.Euler();

// UI elements
const sensorBtn = document.getElementById('sensorBtn');
const sensorStatus = document.getElementById('sensor-status');
const sensorData = document.getElementById('sensor-data');
const valX = document.getElementById('val-x');
const valY = document.getElementById('val-y');
const valZ = document.getElementById('val-z');
const modeGyro = document.getElementById('modeGyro');
const modeAbs = document.getElementById('modeAbs');
const startPrompt = document.getElementById('start-prompt');
const startBtn = document.getElementById('start-btn');
const startNote = document.getElementById('start-note');
const desktopSensorHint = document.getElementById('desktop-sensor-hint');

// Desktop users can control the model with OrbitControls and do not need a
// physical motion sensor to enter the demo.
const usesDesktopControls = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

// Elements behind the start overlay; kept inert while it is visible so
// keyboard focus and assistive tech stay on the prompt.
const backgroundControls = [
    document.getElementById('controls'),
    document.getElementById('repo-link'),
    document.getElementById('model-source'),
];

function setStartPromptHidden(hidden) {
    startPrompt.classList.toggle('hidden', hidden);
    for (const el of backgroundControls) {
        el.inert = !hidden;
    }
}

function showDesktopSensorStatus() {
    sensorStatus.textContent = `${sensorMode}: unavailable`;
}

function setSensorEnabled(enabled) {
    sensorEnabled = enabled;
    sensorBtn.classList.toggle('active', enabled);
    sensorBtn.setAttribute('aria-pressed', String(enabled));
    sensorData.classList.toggle('active', enabled);
}

function handleSensorError(label, event) {
    sensorStatus.textContent = `${label}: ${event.error.name}`;
    if (event.currentTarget === activeSensor) {
        stopSensor();
        setSensorEnabled(false);
    }
}

function startSensor(sensor, label) {
    return new Promise((resolve) => {
        let settled = false;

        const finish = (success, error) => {
            if (settled) return;
            settled = true;
            clearTimeout(timeoutId);
            sensor.removeEventListener('activate', onActivate);
            sensor.removeEventListener('error', onError);
            if (error) {
                sensorStatus.textContent = `${label}: ${error.name}`;
            }
            resolve(success);
        };

        const onActivate = () => finish(true);
        const onError = (event) => finish(false, event.error);

        // Some failure modes fire neither activate nor error (e.g. an
        // unanswered permission prompt); never hang waiting for them.
        const timeoutId = setTimeout(() => finish(false, { name: 'TimeoutError' }), 5000);

        sensor.addEventListener('activate', onActivate);
        sensor.addEventListener('error', onError);

        try {
            sensor.start();
        } catch (error) {
            finish(false, error);
        }
    });
}

async function hasSensorPermissions(names) {
    if (!navigator.permissions?.query) {
        return true;
    }

    try {
        const results = await Promise.all(
            names.map((name) => navigator.permissions.query({ name }))
        );
        return results.every((result) => result.state !== 'denied');
    } catch {
        return true;
    }
}

// Integrate angular velocity (rad/s about the device x/y/z axes) into the
// current orientation as a body-frame quaternion delta. Rotations do not
// commute, so accumulating Euler angles diverges; quaternion deltas do not.
function integrateAngularVelocity(x, y, z, dt) {
    gyroDeltaEuler.set(x * dt, y * dt, z * dt, 'XYZ');
    gyroDeltaQuaternion.setFromEuler(gyroDeltaEuler);
    currentQuaternion.multiply(gyroDeltaQuaternion);
}

// Load model
const fbxLoader = new FBXLoader();
fbxLoader.load(
    'bottiボーン無し.fbx',
    (object) => {
        document.getElementById('loading').style.display = 'none';

        const box = new THREE.Box3().setFromObject(object);
        const size = box.getSize(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z);
        const scale = 20 / maxDim;
        if (!isFinite(scale)) return;
        object.scale.setScalar(scale);

        const center = box.getCenter(new THREE.Vector3());
        object.position.sub(center.multiplyScalar(scale));

        scene.add(object);
        currentModel = object;
    },
    undefined,
    (error) => {
        document.getElementById('loading').textContent = 'error';
    }
);

// Explain directly on the start prompt why enabling failed on this
// browser, instead of only flipping the small status line.
function showStartNote(message) {
    startNote.textContent = message;
    startNote.hidden = false;
}

// Initialize Gyroscope
async function initGyroscope() {
    if (!('Gyroscope' in window)) {
        sensorStatus.textContent = 'gyro: not supported';
        if (!usesDesktopControls) {
            showStartNote('This browser does not implement the Generic Sensor API: Safari and Firefox do not have Gyroscope or AbsoluteOrientationSensor. Try Chrome on Android.');
        }
        return false;
    }

    try {
        const sensor = new Gyroscope({ frequency: 60 });
        activeSensor = sensor;

        sensor.addEventListener('reading', () => {
            // Integrate angular velocity over elapsed time.
            const now = sensor.timestamp;
            const dt = lastGyroTimestamp === null ? 0 : (now - lastGyroTimestamp) / 1000;
            lastGyroTimestamp = now;

            integrateAngularVelocity(sensor.x, sensor.y, sensor.z, dt);

            valX.textContent = sensor.x.toFixed(3);
            valY.textContent = sensor.y.toFixed(3);
            valZ.textContent = sensor.z.toFixed(3);
        });

        sensor.addEventListener('error', (event) => handleSensorError('gyro', event));

        const started = await startSensor(sensor, 'gyro');
        if (!started) {
            stopSensor();
            return false;
        }

        sensorStatus.textContent = 'gyro: active';
        return true;
    } catch (error) {
        sensorStatus.textContent = `gyro: ${error.name}`;
        return false;
    }
}

// Initialize AbsoluteOrientationSensor
async function initAbsoluteOrientation() {
    if (!('AbsoluteOrientationSensor' in window)) {
        sensorStatus.textContent = 'absolute: not supported';
        if (!usesDesktopControls) {
            showStartNote('This browser does not implement the Generic Sensor API: Safari and Firefox do not have AbsoluteOrientationSensor or Gyroscope. Try Chrome on Android.');
        }
        return false;
    }

    try {
        const permitted = await hasSensorPermissions(['accelerometer', 'gyroscope', 'magnetometer']);
        if (!permitted) {
            sensorStatus.textContent = 'absolute: permission denied';
            return false;
        }

        const sensor = new AbsoluteOrientationSensor({ frequency: 60 });
        activeSensor = sensor;

        sensor.addEventListener('reading', () => {
            // Quaternion: [x, y, z, w]
            targetQuaternion.fromArray(sensor.quaternion);

            // Display euler angles for UI
            absoluteDisplayEuler.setFromQuaternion(targetQuaternion);
            valX.textContent = absoluteDisplayEuler.x.toFixed(2);
            valY.textContent = absoluteDisplayEuler.y.toFixed(2);
            valZ.textContent = absoluteDisplayEuler.z.toFixed(2);
        });

        sensor.addEventListener('error', (event) => handleSensorError('absolute', event));

        const started = await startSensor(sensor, 'absolute');
        if (!started) {
            stopSensor();
            return false;
        }

        sensorStatus.textContent = 'absolute: active';
        return true;
    } catch (error) {
        sensorStatus.textContent = `absolute: ${error.name}`;
        return false;
    }
}

// Stop current sensor
function stopSensor() {
    if (activeSensor) {
        activeSensor.stop();
        activeSensor = null;
    }
    lastGyroTimestamp = null;
}

// Initialize based on mode
async function initSensor() {
    stopSensor();

    if (sensorMode === 'gyro') {
        return await initGyroscope();
    } else {
        return await initAbsoluteOrientation();
    }
}

// Toggle sensor
async function toggleSensor() {
    if (sensorBusy) return sensorEnabled;
    sensorBusy = true;
    try {
        if (sensorEnabled) {
            stopSensor();
            setSensorEnabled(false);
            sensorStatus.textContent = `${sensorMode}: paused`;
            return false;
        } else {
            const success = await initSensor();
            if (success) {
                setSensorEnabled(true);
            }
            return success;
        }
    } finally {
        sensorBusy = false;
    }
}

// Switch mode
async function switchMode(mode) {
    if (mode === sensorMode || sensorBusy) return;
    sensorBusy = true;
    try {
        sensorMode = mode;

        // Update UI
        modeGyro.classList.toggle('active', mode === 'gyro');
        modeAbs.classList.toggle('active', mode === 'absolute');
        modeGyro.setAttribute('aria-pressed', String(mode === 'gyro'));
        modeAbs.setAttribute('aria-pressed', String(mode === 'absolute'));

        // Reset rotation state so re-entering a mode starts from a neutral pose
        lastGyroTimestamp = null;
        targetQuaternion.identity();
        currentQuaternion.identity();

        // Restart sensor if active
        if (sensorEnabled) {
            const success = await initSensor();
            setSensorEnabled(success);
        } else {
            sensorStatus.textContent = `${mode}: standby`;
        }

        if (usesDesktopControls) {
            showDesktopSensorStatus();
        }
    } finally {
        sensorBusy = false;
    }
}

// Animation loop
const clock = new THREE.Clock();

function animate() {
    requestAnimationFrame(animate);
    const dt = clock.getDelta();

    if (currentModel && sensorEnabled) {
        if (sensorMode === 'absolute') {
            // Smooth toward the reported orientation with a frame-rate
            // independent factor (~10 time constants per second).
            currentQuaternion.slerp(targetQuaternion, 1 - Math.exp(-10 * dt));
        }
        currentQuaternion.normalize();
        currentModel.quaternion.copy(currentQuaternion);
    }

    controls.update();
    renderer.render(scene, camera);
}
animate();

// Resize
window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
});

// Start prompt
startBtn.addEventListener('click', async () => {
    const success = await toggleSensor();
    if (success) {
        setStartPromptHidden(true);
    }
});

// Desktop can enter immediately and use mouse/trackpad controls without a
// physical motion sensor.
if (usesDesktopControls) {
    showDesktopSensorStatus();
    sensorData.classList.add('active');
    desktopSensorHint.classList.add('active');
    setStartPromptHidden(true);
}

// Sensor toggle
sensorBtn.addEventListener('click', async () => {
    await toggleSensor();
    if (usesDesktopControls && !sensorEnabled) {
        showDesktopSensorStatus();
    }
});

// Mode switches
modeGyro.addEventListener('click', () => switchMode('gyro'));
modeAbs.addEventListener('click', () => switchMode('absolute'));

// Reset
document.getElementById('resetBtn').addEventListener('click', () => {
    lastGyroTimestamp = null;
    targetQuaternion.identity();
    currentQuaternion.identity();

    if (currentModel) {
        currentModel.quaternion.identity();
    }

    camera.position.set(0, 0, 50);
    controls.reset();
});
