# Clicks through the PrintSilo installer the way a person would, clears the usage counts box
# and saves a picture of every page. For a throwaway Windows (build-windows.yml).
param([Parameter(Mandatory)][string]$Setup, [Parameter(Mandatory)][string]$Shots)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public class Win {
  delegate bool Each(IntPtr w, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each f, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr w, Each f, IntPtr p);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr w);
  [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr w);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr w);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr w, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr w, int m, IntPtr a, StringBuilder s);
  [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr w, int m, IntPtr a, IntPtr b);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr w, int m, IntPtr a, IntPtr b);

  // Buttons and boxes a person could click now, by their text.
  public static Dictionary<string, IntPtr> Buttons(int pid) {
    var found = new Dictionary<string, IntPtr>();
    EnumWindows((top, _) => {
      uint owner; GetWindowThreadProcessId(top, out owner);
      if (owner != pid || !IsWindowVisible(top)) return true;
      EnumChildWindows(top, (w, __) => {
        var kind = new StringBuilder(64); GetClassName(w, kind, 64);
        if (kind.ToString() != "Button" || !IsWindowVisible(w) || !IsWindowEnabled(w)) return true;
        var text = new StringBuilder(256); SendMessage(w, 0x000D, (IntPtr)256, text); // WM_GETTEXT
        found[text.ToString().Replace("&", "")] = w;
        return true;
      }, IntPtr.Zero);
      return true;
    }, IntPtr.Zero);
    return found;
  }
  // OK, I Agree, Next, Install and Finish are all control 1 in an NSIS installer.
  public static bool IsMain(IntPtr button) { return GetDlgCtrlID(button) == 1; }
  public static void Clear(IntPtr box) { SendMessage(box, 0x00F1, IntPtr.Zero, IntPtr.Zero); } // BM_SETCHECK
  public static void Click(IntPtr button) { PostMessage(GetParent(button), 0x0111, (IntPtr)GetDlgCtrlID(button), button); } // WM_COMMAND
}
'@
New-Item -ItemType Directory -Force $Shots | Out-Null
function Save-Screen($name) {
  $area = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $picture = New-Object System.Drawing.Bitmap $area.Width, $area.Height
  [System.Drawing.Graphics]::FromImage($picture).CopyFromScreen($area.Location, [System.Drawing.Point]::Empty, $area.Size)
  $picture.Save((Join-Path (Resolve-Path $Shots) "$name.png"))
}

$process = Start-Process $Setup -PassThru
$page = 0
$sawChoice = $false
$end = (Get-Date).AddMinutes(3)
while (-not $process.HasExited) {
  if ((Get-Date) -gt $end) { Save-Screen 'installer-stuck'; $process.Kill(); throw 'The installer did not finish' }
  Start-Sleep -Milliseconds 700
  $buttons = [Win]::Buttons($process.Id)
  $next = $buttons.Keys | Where-Object { [Win]::IsMain($buttons[$_]) } | Select-Object -First 1
  if (-not $next) { continue }
  $page++
  Write-Host "page ${page}: $($buttons.Keys -join ' | ')"
  Save-Screen "installer-$page"
  foreach ($text in @($buttons.Keys)) {
    if ($text -match 'usage counts') { [Win]::Clear($buttons[$text]); $sawChoice = $true }
    if ($text -match '^Run ') { [Win]::Clear($buttons[$text]) }
  }
  [Win]::Click($buttons[$next])
}
if (-not $sawChoice) { throw 'The installer never offered the usage counts choice' }
$marker = "$env:LOCALAPPDATA\Programs\PrintSilo\resources\no-usage-counts"
if (-not (Test-Path $marker)) { throw "No $marker" }
Write-Host 'ok installed, usage counts off'
