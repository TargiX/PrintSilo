const { parentPort, isMarkedAsUntransferable } = require('worker_threads');
const fs = require('fs');
const { Simple3MFLoader } = require('./threemf-loader-simple.js');

function postStatus(message) {
  parentPort.postMessage({ ok: true, type: 'status', message });
}

// Geometry views may share storage. Transfer each owned buffer just once.
function geometryTransfers(json) {
  const buffers = new Set();
  for (const { data } of json.geometries || []) {
    for (const field of [...Object.values(data?.attributes || {}), data?.index]) {
      const buffer = field?.array?.buffer;
      if (buffer instanceof ArrayBuffer && !isMarkedAsUntransferable(buffer)) buffers.add(buffer);
    }
  }
  return [...buffers];
}

parentPort.on('message', async ({ filePath, buffer }) => {
  let arrayBuffer = buffer;

  try {
    if (!arrayBuffer) {
      postStatus('Reading 3MF file...');
      const data = await fs.promises.readFile(filePath);
      arrayBuffer = data.byteLength === data.buffer.byteLength
        ? data.buffer
        : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
    }

    postStatus('Parsing 3MF data...');
    const loader = new Simple3MFLoader({ onStatus: postStatus });
    const jsonData = loader.parse(arrayBuffer);
    if (process.env.PRINTVENTORY_3MF_DIAGNOSTICS === '1') {
      console.info('[3MF] ' + JSON.stringify(require('./threemf-native.js').diagnostics()));
    }
    arrayBuffer = null;

    if (!jsonData) {
      parentPort.postMessage({ ok: false, error: 'Failed to parse 3MF file' });
      return;
    }

    if (jsonData.object && jsonData.object.type !== 'Group') {
      if (jsonData.geometries && jsonData.geometries[0]) {
        jsonData.object.geometry = jsonData.geometries[0].uuid;
      }
      if (jsonData.materials && jsonData.materials[0]) {
        jsonData.object.material = jsonData.materials[0].uuid;
      }
    }

    postStatus('Building preview...');
    parentPort.postMessage({ ok: true, json: jsonData }, geometryTransfers(jsonData));
  } catch (error) {
    parentPort.postMessage({
      ok: false,
      error: error && error.message ? error.message : String(error)
    });
  }
});
