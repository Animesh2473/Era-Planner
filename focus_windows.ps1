$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$browserNames = @('chrome','msedge','brave','firefox','opera','vivaldi','arc')
$root = [System.Windows.Automation.AutomationElement]::RootElement
$top = $root.FindAll(
    [System.Windows.Automation.TreeScope]::Children,
    [System.Windows.Automation.Condition]::TrueCondition
)
$tabCondition = [System.Windows.Automation.PropertyCondition]::new(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::TabItem
)
$windows = @()
foreach ($element in $top) {
    try {
        $name = $element.Current.Name
        if ([string]::IsNullOrWhiteSpace($name)) { continue }
        $process = Get-Process -Id $element.Current.ProcessId -ErrorAction Stop
        $app = $process.ProcessName
        if ($app -in @('explorer','ShellExperienceHost','SearchHost','StartMenuExperienceHost')) { continue }
        $tabs = @()
        if ($browserNames -contains $app.ToLowerInvariant()) {
            $items = $element.FindAll([System.Windows.Automation.TreeScope]::Descendants, $tabCondition)
            foreach ($item in $items) {
                try {
                    $tabName = $item.Current.Name
                    if (-not [string]::IsNullOrWhiteSpace($tabName)) { $tabs += $tabName }
                } catch {}
            }
        }
        $windows += @{ app = $app; title = $name; browser = ($browserNames -contains $app.ToLowerInvariant()); tabs = @($tabs) }
    } catch {}
}
ConvertTo-Json -InputObject @($windows) -Depth 5 -Compress
