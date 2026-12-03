using UnityEngine;

public class Coin : MonoBehaviour
{
    [SerializeField] private float rotateSpeed = 36f;
    [SerializeField] private float bounceHeight = 0.3f;
    [SerializeField] private float bounceSpeed = 0.16f;

    private Vector3 startPos;
    private float offset;

    void Start()
    {
        transform.Rotate(0f, Random.Range(0f, 180f), 0f);
        startPos = transform.position;
        offset = Random.Range(0f, Mathf.PI);
    }

    void Update()
    {
        transform.Rotate(0f, rotateSpeed * Time.deltaTime, 0f);

        // b is the cycle
        float b = (Time.time * bounceSpeed + offset) * 2f * Mathf.PI;
        float y = bounceHeight * Mathf.Sin(b);
        transform.position = startPos + (Vector3.up * y);
    }

    private void OnTriggerEnter(Collider other)
    {
        // will not raise error if it's not the player handler that entered the trigger
        PlayerHandler ph = other.GetComponent<PlayerHandler>();
        if (ph != null)
        {
            ph.addPoints(1);
            Destroy(this.gameObject);
        }
    }
}
