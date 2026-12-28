using System;
using System.Collections;
using System.Collections.Generic;
using UnityEngine;
using ARVisionInspect.Core;
using ARVisionInspect.Visualization;

namespace ARVisionInspect.Workflow
{
    public enum InspectionState
    {
        Idle,
        ProductSelected,
        TrackingAlignment,
        OpticalResolutionCheck,
        ScanningSurfaceDefects,
        EvaluatingMetrology,
        InspectionComplete,
        InspectionFailed
    }

    /// <summary>
    /// Master orchestration controller for the Android AR mobile inspection application.
    /// Manages state transitions, sensor gating, freeze-frame evidence, and backend API sync.
    /// </summary>
    public class InspectionSessionController : MonoBehaviour
    {
        [Header("Subsystem References")]
        [SerializeField] private ARRegistrationManager registrationManager;
        [SerializeField] private OpticalResolutionValidator opticalValidator;
        [SerializeField] private CADOverlayRenderer cadRenderer;
        [SerializeField] private DefectAnnotationManager defectManager;
        [SerializeField] private DimensionalAnnotationManager dimensionalManager;

        [Header("Session Parameters")]
        [SerializeField] private string activeProductCode = "ERC-MKV";
        [SerializeField] private string operatorName = "Chief AR Metrologist";

        public InspectionState CurrentState { get; private set; } = InspectionState.Idle;
        public bool IsFrameFrozen { get; private set; } = false;

        public event Action<InspectionState> OnStateChanged;

        private void Start()
        {
            SetState(InspectionState.ProductSelected);
        }

        public void SelectProduct(string productCode)
        {
            activeProductCode = productCode;
            SetState(InspectionState.TrackingAlignment);
        }

        public void TriggerInspectionScan()
        {
            if (CurrentState != InspectionState.TrackingAlignment)
            {
                Debug.LogWarning("[AR VisionInspect] Cannot scan: Component is not currently registered in 6DoF.");
                return;
            }

            // Gating 1: Registration Confidence
            if (registrationManager.TrackingConfidence < 0.85f)
            {
                Debug.LogError("[AR VisionInspect] Gating Rejected: Tracking confidence below 85%. Re-align component.");
                return;
            }

            // Gating 2: 0.5 mm Physical Optical Resolution Check
            if (!opticalValidator.IsOpticalResolutionAdequate)
            {
                Debug.LogError($"[AR VisionInspect] Gating Rejected: {opticalValidator.ResolutionWarningMessage}");
                SetState(InspectionState.InspectionFailed);
                return;
            }

            StartCoroutine(ExecuteInspectionRoutine());
        }

        private IEnumerator ExecuteInspectionRoutine()
        {
            SetState(InspectionState.ScanningSurfaceDefects);
            yield return new WaitForSeconds(0.4f); // Camera capture & AI inference

            SetState(InspectionState.EvaluatingMetrology);
            yield return new WaitForSeconds(0.4f); // Point cloud registration & caliper measurement

            SetState(InspectionState.InspectionComplete);
        }

        public void ToggleFreezeFrame()
        {
            IsFrameFrozen = !IsFrameFrozen;
            Time.timeScale = IsFrameFrozen ? 0.0f : 1.0f;
            Debug.Log($"[AR VisionInspect] Frame Freeze: {IsFrameFrozen}");
        }

        private void SetState(InspectionState newState)
        {
            CurrentState = newState;
            OnStateChanged?.Invoke(newState);
            Debug.Log($"[AR VisionInspect] State Transition: {newState}");
        }
    }
}
