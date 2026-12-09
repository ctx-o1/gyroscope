# Gyroscope API Demo

A small demo of the browser's Generic Sensor API (`Gyroscope` and `AbsoluteOrientationSensor`) using a 3D model.

**[Checkout the Live Demo!](https://ctx-o1.github.io/gyroscope/)**

## Modes

**Gyroscope mode** uses `Gyroscope`. It reads angular velocity from `x`, `y`, and `z` in radians per second, then integrates those values over time to rotate the model. This is relative motion, so it can drift.

**Absolute mode** uses `AbsoluteOrientationSensor`. It reads a quaternion from the browser and smoothly rotates the model toward it. This is absolute orientation from sensor fusion, usually accelerometer, gyroscope, and magnetometer.

### TL;DR

- Gyroscope: gives spin speed, needs dt integration, relative, drifts
- AbsoluteOrientationSensor: gives final orientation, uses quaternion directly, absolute, more stable, but depends on sensor fusion

## Browser support

The Generic Sensor API (`Gyroscope`, `AbsoluteOrientationSensor`) is available only in Chromium browsers. Motion sensors require a **secure context** (HTTPS or localhost). Iframes embedding this page need `allow="accelerometer; gyroscope; magnetometer"`.

## Model

Low-poly 3D Bocchi model used here:
[bottiボーン無し](https://3d.nicovideo.jp/works/td87197) by ByNEET — FBX format with texture.
Thanks for creating this model!

## License

MIT.

The 3D model and its textures are **not** covered by this license.
