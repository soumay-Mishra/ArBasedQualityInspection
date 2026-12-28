using System.Collections.Generic;
using UnityEngine;

namespace ARVisionInspect.Visualization
{
    [System.Serializable]
    public struct MeasurementAnnotationData
    {
        public string featureName;
        public float nominalMm;
        public float actualMm;
        public float deviationMm;
        public string decision; // PASS, FAIL, UNCERTAIN
        public Vector3 startAnchorMm;
        public Vector3 endAnchorMm;
    }

    /// <summary>
    /// Visualizes 3D dimensional caliper arrows, tolerance callouts, and ISO status tags in AR.
    /// </summary>
    public class DimensionalAnnotationManager : MonoBehaviour
    {
        [Header("Callout Template")]
        [SerializeField] private GameObject dimensionalPlaquePrefab;
        [SerializeField] private Material lineMaterial;
        [SerializeField] private Transform cadRootTransform;

        private readonly List<GameObject> activeAnnotations = new List<GameObject>();

        public void DisplayMeasurements(List<MeasurementAnnotationData> measurements)
        {
            ClearAnnotations();

            foreach (var m in measurements)
            {
                Vector3 p1 = m.startAnchorMm * 0.001f;
                Vector3 p2 = m.endAnchorMm * 0.001f;
                Vector3 midpoint = (p1 + p2) * 0.5f;

                // Color code by decision
                Color tagColor = m.decision switch
                {
                    "PASS" => new Color(0.15f, 0.79f, 0.54f),    // Green
                    "FAIL" => new Color(1.0f, 0.35f, 0.39f),     // Red
                    _ => new Color(0.96f, 0.73f, 0.26f)          // Amber/Yellow
                };

                // Draw 3D Line
                GameObject lineObj = new GameObject($"Line_{m.featureName}");
                lineObj.transform.parent = cadRootTransform;
                lineObj.transform.localPosition = Vector3.zero;

                LineRenderer lr = lineObj.AddComponent<LineRenderer>();
                lr.useWorldSpace = false;
                lr.startWidth = 0.002f;
                lr.endWidth = 0.002f;
                lr.positionCount = 2;
                lr.SetPosition(0, p1);
                lr.SetPosition(1, p2);
                lr.material = lineMaterial != null ? lineMaterial : new Material(Shader.Find("Sprites/Default"));
                lr.startColor = tagColor;
                lr.endColor = tagColor;

                activeAnnotations.Add(lineObj);
            }
        }

        public void ClearAnnotations()
        {
            foreach (var a in activeAnnotations)
            {
                if (a != null) Destroy(a);
            }
            activeAnnotations.Clear();
        }
    }
}
