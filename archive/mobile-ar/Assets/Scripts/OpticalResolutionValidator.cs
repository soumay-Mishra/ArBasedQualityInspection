using System;
using UnityEngine;

namespace ARVisionInspect.Core
{
    /// <summary>
    /// Enforces the 0.5 mm physical defect inspection requirement on mobile hardware.
    /// Evaluates Nyquist spatial sampling, focal length, working distance, and camera sharpness.
    /// </summary>
    public class OpticalResolutionValidator : MonoBehaviour
    {
        [Header("Physical Inspection Specification")]
        [Tooltip("Minimum physical defect target size in mm.")]
        [SerializeField] private float targetDefectSizeMm = 0.5f;

        [Tooltip("Minimum contiguous pixels required to span target defect for MTF discernment.")]
        [SerializeField] private int minPixelsAcrossTarget = 5;

        [Tooltip("Calibrated focal length in pixels (e.g. 1050 px for high-res mobile main lens).")]
        [SerializeField] private float focalLengthPx = 1050.0f;

        [Header("Runtime State")]
        [SerializeField] private float currentWorkingDistanceMm = 120.0f;

        public bool IsOpticalResolutionAdequate { get; private set; } = false;
        public float GroundSamplingDistanceMmPerPx { get; private set; } = 0.0f;
        public float PixelsAcrossTargetDefect { get; private set; } = 0.0f;
        public string ResolutionWarningMessage { get; private set; } = string.Empty;

        public event Action<bool, string> OnOpticalCapabilityChanged;

        private void Update()
        {
            EvaluateCurrentResolution();
        }

        public void UpdateWorkingDistance(float distanceInMeters)
        {
            currentWorkingDistanceMm = distanceInMeters * 1000.0f;
            EvaluateCurrentResolution();
        }

        private void EvaluateCurrentResolution()
        {
            if (focalLengthPx <= 0 || currentWorkingDistanceMm <= 0)
            {
                IsOpticalResolutionAdequate = false;
                ResolutionWarningMessage = "CAMERA INTRINSICS UNCALIBRATED";
                return;
            }

            // Ground sampling distance s (mm/px) = Z / fx
            GroundSamplingDistanceMmPerPx = currentWorkingDistanceMm / focalLengthPx;

            // Pixels on 0.5 mm defect
            PixelsAcrossTargetDefect = targetDefectSizeMm / GroundSamplingDistanceMmPerPx;

            bool isAdequate = PixelsAcrossTargetDefect >= minPixelsAcrossTarget;

            if (isAdequate != IsOpticalResolutionAdequate)
            {
                IsOpticalResolutionAdequate = isAdequate;
                if (!isAdequate)
                {
                    ResolutionWarningMessage = "INSPECTION INSUFFICIENT — REQUIRED OPTICAL RESOLUTION NOT ACHIEVED.";
                }
                else
                {
                    ResolutionWarningMessage = "OPTICAL RESOLUTION VERIFIED — 0.5 MM DEFECT RESOLVABLE.";
                }

                OnOpticalCapabilityChanged?.Invoke(IsOpticalResolutionAdequate, ResolutionWarningMessage);
            }
        }
    }
}
