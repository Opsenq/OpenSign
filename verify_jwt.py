
import jwt
import sys

token = "eyJhbGciOiJIUzI1NiJ9.eyJleHRlcm5hbF91c2VyX2lkIjoiY21rZnB4aXZ1MDAwMDdqcGVmd3lvYTJ4dyIsImVtYWlsIjoiaGFyc2hpdEBvcHNlbnEuY29tIiwibmFtZSI6IkhhcnNoaXQgU2hhcm1hIiwicGxhbiI6IkZSRUUiLCJyYXRlX2xpbWl0cyI6eyJkb2N1bWVudHNfcGVyX2RheSI6NSwic2lnbmF0dXJlc19wZXJfZGF5IjoxMCwiYXBpX3JlcXVlc3RzX3Blcl9taW4iOjMwLCJtYXhfZmlsZV9zaXplX21iIjoxMH0sImZlYXR1cmVzIjp7ImVzaWduX2VuYWJsZWQiOnRydWUsInRlbXBsYXRlc19lbmFibGVkIjpmYWxzZSwiZW1haWxfbm90aWZpY2F0aW9uc19lbmFibGVkIjpmYWxzZSwiZGlnaXRhbF9zaWduYXR1cmVfZW5hYmxlZCI6dHJ1ZSwiYmF0Y2hfZG9jdW1lbnRzX2VuYWJsZWQiOmZhbHNlfSwiaWF0IjoxNzY4NTMwNjMxLCJpc3MiOiJodHRwczovL3V0aWxpdHkub3BzZW5xLmNvbSIsImF1ZCI6ImVzaWduIiwiZXhwIjoxNzY4NTMxNTMxfQ.aYT4PW4e1AOCHSqzfMoBVWrvWv-VrSW-ek1okP2BVmk"
secret = "secret123"

try:
    decoded = jwt.decode(token, secret, algorithms=["HS256"], audience="esign", issuer="https://utility.opsenq.com")
    print("SUCCESS: Token is valid!")
    print(decoded)
except Exception as e:
    print(f"ERROR: {str(e)}")
