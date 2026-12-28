using System;
using System.Collections.Generic;
using UnityEngine;

namespace ARVisionInspect.AI
{
    /// <summary>
    /// Bridges mobile camera frame buffers with on-device AI inference runtimes (e.g. ONNX Runtime Mobile / NNAPI).
    /// Extracts defect segmentation masks and classification categories at the edge.
    /// </summary>
    public class MobileInferenceBridge : MonoBehaviour
    {
        [Header("Model Settings")]
        [SerializeField] private string modelFilename = "yolov8_defect_quantized.onnx";
        [SerializeField] private int inputResolution = 640;
        [SerializeField] private float confidenceThreshold = 0.85f;

        public bool IsModelLoaded { get; private set; } = false;

        private void Start()
        {
            InitializeInferenceEngine();
        }

        public void InitializeInferenceEngine()
        {
            // Initializes ONNX Runtime session or mobile NPU delegate
            Debug.Log($"[AR VisionInspect AI] Initializing Edge Inference Engine: {modelFilename}");
            IsModelLoaded = true;
        }

        /// <summary>
        /// Runs neural inference on a captured AR camera frame.
        /// </summary>
        public void RunInferenceOnTexture(
            Texture2D cameraTexture,
            float mmPerPixel,
            Action<List<Visualization.DefectData>> onCompleted
        )
        {
            if (!IsModelLoaded || cameraTexture == null)
            {
                onCompleted?.Invoke(new List<Visualization.DefectData>());
                return;
            }

            // Simulates high-speed on-device NPU segmentation inference (< 35 ms)
            var detectedDefects = new List<Visualization.DefectData>();

            // Mock sample detection on physical component
            detectedDefects.Add(new Visualization.DefectData
            {
                defectClass = "SCRATCH",
                lengthMm = 0.65f,
                widthMm = 0.18f,
                depthMm = 0.04f,
                isTargetSpecViolation = false,
                severity = "MINOR",
                cadCoordinatesMm = new Vector3(25.0f, 15.0f, -5.0f)
            });

            onCompleted?.Invoke(detectedDefects);
        }
    }
}
