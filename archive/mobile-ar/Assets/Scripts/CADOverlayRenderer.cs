using UnityEngine;

namespace ARVisionInspect.Visualization
{
    public enum CADRenderMode
    {
        WireframeBlueprint,
        SemiTransparentIdeal,
        DeviationHeatmap,
        DefectsOnly
    }

    /// <summary>
    /// Renders registered CAD model geometry in AR with wireframe, transparency, and heatmap modes.
    /// </summary>
    public class CADOverlayRenderer : MonoBehaviour
    {
        [Header("Materials")]
        [SerializeField] private Material wireframeMaterial;
        [SerializeField] private Material transparentMaterial;
        [SerializeField] private Material heatmapMaterial;

        [Header("Appearance Settings")]
        [Range(0.05f, 1.0f)]
        [SerializeField] private float modelOpacity = 0.65f;
        [SerializeField] private CADRenderMode currentMode = CADRenderMode.SemiTransparentIdeal;

        private MeshRenderer[] targetRenderers;

        private void Awake()
        {
            targetRenderers = GetComponentsInChildren<MeshRenderer>();
        }

        public void SetRenderMode(CADRenderMode mode)
        {
            currentMode = mode;
            ApplyMaterialMode();
        }

        public void SetOpacity(float opacity)
        {
            modelOpacity = Mathf.Clamp01(opacity);
            if (transparentMaterial != null)
            {
                Color c = transparentMaterial.color;
                c.a = modelOpacity;
                transparentMaterial.color = c;
            }
        }

        private void ApplyMaterialMode()
        {
            Material targetMat = currentMode switch
            {
                CADRenderMode.WireframeBlueprint => wireframeMaterial,
                CADRenderMode.DeviationHeatmap => heatmapMaterial,
                _ => transparentMaterial
            };

            if (targetMat == null || targetRenderers == null) return;

            foreach (var r in targetRenderers)
            {
                r.material = targetMat;
                r.enabled = (currentMode != CADRenderMode.DefectsOnly);
            }
        }
    }
}
