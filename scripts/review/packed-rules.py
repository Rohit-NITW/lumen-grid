def permit_review_encoding(document):
    # The local receiver transmits a lossless base64url string containing 400 unsigned
    # 12-bit samples. Physical receivers retain their ADC array and scalar summary formats.
    raw = document["rules"]["stage2Raw"]["$device"]["$relay"]["$ct"]
    old = raw[".validate"]
    wire_choice = "(newData.hasChild('samples') !== newData.hasChild('signal'))"
    if wire_choice not in old:
        raise RuntimeError("Review the physical waveform contract before generating simulator rules.")
    raw[".validate"] = (old.replace(wire_choice, "((newData.hasChild('reviewSamples') && !newData.hasChild('samples') && !newData.hasChild('signal')) || (!newData.hasChild('reviewSamples') && "+wire_choice+"))", 1)
        + " && (!data.exists() || data.child('batchId').val() !== newData.child('batchId').val() || data.hasChild('reviewSamples') === newData.hasChild('reviewSamples'))")
    raw["reviewSamples"] = {".validate": "newData.isString() && newData.val().length === 808 && newData.val().matches(/^u12be64:[A-Za-z0-9_-]+$/) && (!data.parent().child('bootId').exists() || data.parent().child('batchId').val() !== newData.parent().child('batchId').val() || newData.val() === data.val())"}
    return document
