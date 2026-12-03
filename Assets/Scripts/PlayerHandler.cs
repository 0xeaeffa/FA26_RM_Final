using UnityEngine;
using UnityEngine.UIElements.Experimental;
// using UnityEngine.InputSystem;

public class PlayerHandler : MonoBehaviour
{
    Rigidbody rb;

    [SerializeField] private float playerSpeed;
    private int points = 0;

    void Awake()
    {
        rb = GetComponent<Rigidbody>();
    }

    // Start is called once before the first execution of Update after the MonoBehaviour is created
    void Start()
    {
        
    }

    // use FixedUpdate() for physics as opposed to Update() :0
    void FixedUpdate()
    {
        Vector3 movement = new Vector3(Input.GetAxis("Horizontal"), 0, Input.GetAxis("Vertical"));
        rb.MovePosition(rb.position + (movement * playerSpeed * Time.fixedDeltaTime));
    }


    public void addPoints(int value)
    {
        points += value;
    }
}
