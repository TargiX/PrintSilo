# Clicks through the PrintSilo installer the way a person would, clears the usage counts box
# and saves a picture of every page. For a throwaway Windows (build-windows.yml).
param([Parameter(Mandatory)][string]$Setup, [Parameter(Mandatory)][string]$Shots)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing
$Element = [System.Windows.Automation.AutomationElement]
$Scope = [System.Windows.Automation.TreeScope]
$Type = [System.Windows.Automation.ControlType]
New-Item -ItemType Directory -Force $Shots | Out-Null

function Get-Controls($window, $type) {
  $is = New-Object System.Windows.Automation.PropertyCondition($Element::ControlTypeProperty, $type)
  @($window.FindAll($Scope::Descendants, $is) | Where-Object { $_.Current.IsEnabled -and -not $_.Current.IsOffscreen })
}
function Clear-Box($box) {
  $toggle = $box.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern)
  if ($toggle.Current.ToggleState -eq 'On') { $toggle.Toggle() }
  if ($toggle.Current.ToggleState -ne 'Off') { throw "Could not clear '$($box.Current.Name)'" }
}
function Save-Screen($name) {
  $area = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $picture = New-Object System.Drawing.Bitmap $area.Width, $area.Height
  [System.Drawing.Graphics]::FromImage($picture).CopyFromScreen($area.Location, [System.Drawing.Point]::Empty, $area.Size)
  $picture.Save((Join-Path (Resolve-Path $Shots) "$name.png"))
}

$process = Start-Process $Setup -PassThru
$mine = New-Object System.Windows.Automation.PropertyCondition($Element::ProcessIdProperty, $process.Id)
$page = 0
$sawChoice = $false
$end = (Get-Date).AddMinutes(4)
while (-not $process.HasExited) {
  if ((Get-Date) -gt $end) { Save-Screen 'installer-stuck'; $process.Kill(); throw 'The installer did not finish' }
  Start-Sleep -Milliseconds 700
  try {
    foreach ($window in $Element::RootElement.FindAll($Scope::Children, $mine)) {
      $button = Get-Controls $window $Type::Button | Where-Object { $_.Current.Name -match '^(OK|Next >|Install|Finish)$' } | Select-Object -First 1
      if (-not $button) { continue }
      $page++
      Save-Screen "installer-$page"
      foreach ($box in Get-Controls $window $Type::CheckBox) {
        Write-Host "  box: $($box.Current.Name)"
        if ($box.Current.Name -match 'usage counts') { Clear-Box $box; $sawChoice = $true }
        if ($box.Current.Name -match '^Run ') { Clear-Box $box }
      }
      Write-Host "page $page`: $($button.Current.Name)"
      $button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
    }
  } catch {
    # The page may change while it is being read.
    if ("$($_.Exception) $($_.Exception.InnerException)" -notmatch 'ElementNotAvailable') { throw }
  }
}
if (-not $sawChoice) { throw 'The installer never offered the usage counts choice' }
$marker = "$env:LOCALAPPDATA\Programs\PrintSilo\resources\no-usage-counts"
if (-not (Test-Path $marker)) { throw "No $marker" }
Write-Host 'ok installed, usage counts off'
