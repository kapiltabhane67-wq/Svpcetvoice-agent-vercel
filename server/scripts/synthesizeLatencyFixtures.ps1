$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$latencyFixtureDir = Join-Path $PSScriptRoot '../../tmp/latency-audio'
New-Item -ItemType Directory -Path $latencyFixtureDir -Force | Out-Null
$latencySynth = [System.Speech.Synthesis.SpeechSynthesizer]::new()
$latencyFormat = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$latencyPhrases = @('Hello, can we talk normally?', 'What is the published full fee for M C A, open category?', 'Please check that same M C A open category full fee again.')
try {
  for ($latencyIndex = 0; $latencyIndex -lt $latencyPhrases.Count; $latencyIndex++) {
    $latencyTarget = Join-Path $latencyFixtureDir "$latencyIndex.wav"
    $latencySynth.SetOutputToWaveFile($latencyTarget, $latencyFormat)
    $latencySynth.Speak($latencyPhrases[$latencyIndex])
    $latencySynth.SetOutputToNull()
    Write-Output $latencyTarget
  }
} finally { $latencySynth.Dispose() }
