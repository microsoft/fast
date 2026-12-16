# Upgrading to FAST Test Harness 0.9

FAST Test Harness 0.9 requires FAST Build `^0.26.0` when the optional converter
peer is installed. Update them together if your project uses source generation
or server rendering:

```shell
npm install --save-dev @microsoft/fast-test-harness@^0.9.0 @microsoft/fast-build@^0.26.0
```

Default harness configurations that do not use the converter can continue to
omit FAST Build.
