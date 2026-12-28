using System.Collections.Generic;
using UnityEngine;

namespace ARVisionInspect.Visualization
{
    [System.Serializable]
    public struct DefectData
    {
        public string defectClass;
        public float lengthMm;
        public float widthMm;
        public float depthMm;
        public bool isTargetSpecViolation;
        public string severity;
        public Vector3 cadCoordinatesMm;
    }

    /// <summary>
    /// Spawns and manages 3D persistent spatial annotations for detected surface defects.
    /// Anchors annotations to physical component surfaces in AR world coordinates.
    /// </summary>
    public class DefectAnnotationManager : MonoBehaviour
    {
        [Header("Prefab Template")]
        [SerializeField] private GameObject defectMarkerPrefab;
        [SerializeField] private Transform cadRootTransform;

        private readonly List<GameObject> activeMarkers = new List<GameObject>();

        public void ClearMarkers()
        {
            foreach (var marker in activeMarkers)
            {
                if (marker != null) Destroy(marker);
            }
            activeMarkers.Clear();
        }

        public void SpawnDefectMarkers(List<DefectData> defects)
        {
            ClearMarkers();

            foreach (var d in defects)
            {
                // Convert CAD coordinates (mm) to Unity local meters (1 mm = 0.001 m)
                Vector3 localPos = d.cadCoordinatesMm * 0.001f;

                GameObject markerObj = defectMarkerPrefab != null
                    ? Instantiate(defectMarkerPrefab, cadRootTransform)
                    : GameObject.CreatePrimitive(PrimitiveType.Sphere);

                markerObj.transform.parent = cadRootTransform;
                markerObj.transform.localPosition = localPos;
                markerObj.transform.localScale = Vector3.one * 0.015f; // 15mm visual pin

                // Apply color coding
                var renderer = markerObj.GetComponent<Renderer>();
                if (renderer != null)
                {
                    renderer.material.color = d.isTargetSpecViolation ? Color.red : Color.yellow;
                }

                activeMarkers.Add(markerObj);
            }
        }
    }
}
