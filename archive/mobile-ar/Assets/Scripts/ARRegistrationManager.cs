using System;
using UnityEngine;
using UnityEngine.XR.ARFoundation;
using UnityEngine.XR.ARSubsystems;

namespace ARVisionInspect.Core
{
    public enum RegistrationMode
    {
        MarkerArUco,
        MarkerAprilTag,
        MarkerlessCADEdge
    }

    /// <summary>
    /// Manages 6DoF rigid CAD-to-real-object registration and persistent AR tracking.
    /// Integrates ARFoundation (ARTrackedImageManager, ARAnchorManager) with PnP pose refinement.
    /// </summary>
    public class ARRegistrationManager : MonoBehaviour
    {
        [Header("AR Foundation Subsystems")]
        [SerializeField] private ARSession arSession;
        [SerializeField] private ARSessionOrigin sessionOrigin;
        [SerializeField] private ARCameraManager cameraManager;
        [SerializeField] private ARAnchorManager anchorManager;
        [SerializeField] private ARTrackedImageManager trackedImageManager;

        [Header("Registration Configuration")]
        [SerializeField] private RegistrationMode currentMode = RegistrationMode.MarkerlessCADEdge;
        [SerializeField] private float minAcceptableConfidence = 0.85f;
        [SerializeField] private float maxReprojectionErrorPx = 2.5f;

        [Header("Target CAD Model")]
        [SerializeField] private GameObject cadModelPrefab;
        private GameObject spawnedCADInstance;
        private ARAnchor objectAnchor;

        // Telemetry
        public float TrackingConfidence { get; private set; } = 0.0f;
        public bool IsRegistered { get; private set; } = false;
        public Matrix4x4 TransformCadFromCamera { get; private set; } = Matrix4x4.identity;

        public event Action<bool, float> OnRegistrationStatusChanged;

        private void Awake()
        {
            if (cameraManager == null) cameraManager = FindObjectOfType<ARCameraManager>();
            if (anchorManager == null) anchorManager = FindObjectOfType<ARAnchorManager>();
        }

        private void OnEnable()
        {
            if (trackedImageManager != null)
                trackedImageManager.trackedImagesChanged += OnTrackedImagesChanged;
        }

        private void OnDisable()
        {
            if (trackedImageManager != null)
                trackedImageManager.trackedImagesChanged -= OnTrackedImagesChanged;
        }

        /// <summary>
        /// Mode A: Marker-assisted registration callback (ArUco / AprilTag).
        /// </summary>
        private void OnTrackedImagesChanged(ARTrackedImagesChangedEventArgs args)
        {
            if (currentMode == RegistrationMode.MarkerlessCADEdge) return;

            foreach (var trackedImage in args.added)
            {
                ApplyMarkerRegistration(trackedImage);
            }
            foreach (var trackedImage in args.updated)
            {
                if (trackedImage.trackingState == TrackingState.Tracking)
                {
                    ApplyMarkerRegistration(trackedImage);
                }
            }
        }

        private void ApplyMarkerRegistration(ARTrackedImage trackedImage)
        {
            Vector3 markerPos = trackedImage.transform.position;
            Quaternion markerRot = trackedImage.transform.rotation;

            // In calibrated setup, marker offset relative to CAD origin is known
            Vector3 cadOffset = new Vector3(0.0f, 0.0f, 0.0f);
            Quaternion cadRotationOffset = Quaternion.identity;

            Vector3 targetCADPos = markerPos + markerRot * cadOffset;
            Quaternion targetCADRot = markerRot * cadRotationOffset;

            AnchorCADModel(targetCADPos, targetCADRot, 0.98f);
        }

        /// <summary>
        /// Mode B: Markerless registration via CAD-Edge feature matching & PnP.
        /// </summary>
        public void ComputeMarkerlessRegistration(Vector3 estimatedPos, Quaternion estimatedRot, float confidenceScore, float reprojectionError)
        {
            if (confidenceScore < minAcceptableConfidence || reprojectionError > maxReprojectionErrorPx)
            {
                Debug.LogWarning($"[AR VisionInspect] Registration rejected: Confidence {confidenceScore:F2} < {minAcceptableConfidence} or Reprojection Error {reprojectionError:F1}px > {maxReprojectionErrorPx}px.");
                IsRegistered = false;
                OnRegistrationStatusChanged?.Invoke(false, confidenceScore);
                return;
            }

            AnchorCADModel(estimatedPos, estimatedRot, confidenceScore);
        }

        private void AnchorCADModel(Vector3 worldPos, Quaternion worldRot, float confidence)
        {
            TrackingConfidence = confidence;

            if (spawnedCADInstance == null && cadModelPrefab != null)
            {
                spawnedCADInstance = Instantiate(cadModelPrefab, worldPos, worldRot);
            }
            else if (spawnedCADInstance != null)
            {
                spawnedCADInstance.transform.position = worldPos;
                spawnedCADInstance.transform.rotation = worldRot;
            }

            // Create persistent ARAnchor to lock to physical spatial coordinates
            if (objectAnchor == null && anchorManager != null)
            {
                Pose anchorPose = new Pose(worldPos, worldRot);
                objectAnchor = anchorManager.AddAnchor(anchorPose);
                if (objectAnchor != null && spawnedCADInstance != null)
                {
                    spawnedCADInstance.transform.parent = objectAnchor.transform;
                }
            }

            IsRegistered = true;
            UpdateCameraToCADTransform();
            OnRegistrationStatusChanged?.Invoke(true, TrackingConfidence);
        }

        private void UpdateCameraToCADTransform()
        {
            if (Camera.main != null && spawnedCADInstance != null)
            {
                Matrix4x4 camToWorld = Camera.main.transform.localToWorldMatrix;
                Matrix4x4 worldToCad = spawnedCADInstance.transform.worldToLocalMatrix;
                TransformCadFromCamera = worldToCad * camToWorld;
            }
        }

        public void ResetAlignment()
        {
            IsRegistered = false;
            TrackingConfidence = 0.0f;
            if (objectAnchor != null)
            {
                Destroy(objectAnchor.gameObject);
                objectAnchor = null;
            }
            if (spawnedCADInstance != null)
            {
                Destroy(spawnedCADInstance);
                spawnedCADInstance = null;
            }
            OnRegistrationStatusChanged?.Invoke(false, 0.0f);
        }
    }
}
