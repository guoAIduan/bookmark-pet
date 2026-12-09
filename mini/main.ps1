param([switch]$Smoke)

# 书签小宠 mini —— WebView2 壳主进程
# 宠物窗：WPF 原生（逐像素透明、原生拖放）
# 面板窗：WinForms + WebView2，加载 ../src/panel.html（复用 Electron 版界面）
# 业务逻辑：注入 ../shared/*.js + app/prelude.js 到页面，数据走本进程落盘
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$script:Root = Split-Path -Parent $PSCommandPath
# 开发目录（mini 在项目内）与扁平分发包（main.ps1 与 src/ 同级）都能用
if (Test-Path (Join-Path $script:Root 'src\panel.html')) {
  $script:Proj = $script:Root
} else {
  $script:Proj = Split-Path -Parent $script:Root
}
$script:Lib = Join-Path $script:Root 'lib'
$script:AppDir = Join-Path $script:Root 'app'
$script:DataDir = Join-Path $env:APPDATA 'bookmark-pet'
$script:LogFile = Join-Path $script:DataDir 'mini.log'
$script:BookmarksFile = Join-Path $script:DataDir 'bookmarks.json'
$script:ConfigFile = Join-Path $script:DataDir 'config.json'
$script:WvDataDir = Join-Path $env:LOCALAPPDATA 'bookmark-pet-mini\webview'
$script:PanelFile = Join-Path $script:Proj 'src\panel.html'
$script:PET_W = 154
$script:PET_H = 232

if (-not (Test-Path $script:DataDir)) { New-Item -ItemType Directory -Path $script:DataDir -Force | Out-Null }
if (-not (Test-Path $script:WvDataDir)) { New-Item -ItemType Directory -Path $script:WvDataDir -Force | Out-Null }

function Log([string]$m) {
  try { Add-Content -Path $script:LogFile -Value ('[' + (Get-Date).ToString('yyyy-MM-dd HH:mm:ss') + '] ' + $m) -Encoding UTF8 } catch { }
}

Log '---------- mini start ----------'
Log ('proj = ' + $script:Proj)

# ---------- 单实例 ----------
try {
  $script:Mutex = New-Object System.Threading.Mutex($false, 'Local\BookmarkPetMini')
  if (-not $script:Mutex.WaitOne(0)) { Log 'another instance is running, exit'; exit }
} catch { Log ('mutex error: ' + $_.Exception.Message) }

# ---------- 装配 ----------
try {
  $env:PATH = $script:Lib + ';' + $env:PATH
  [void][System.Reflection.Assembly]::LoadFrom((Join-Path $script:Lib 'Microsoft.Web.WebView2.Core.dll'))
  [void][System.Reflection.Assembly]::LoadFrom((Join-Path $script:Lib 'Microsoft.Web.WebView2.WinForms.dll'))
  Add-Type -AssemblyName PresentationFramework
  Add-Type -AssemblyName PresentationCore
  Add-Type -AssemblyName WindowsBase
  Add-Type -AssemblyName System.Xaml
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  Add-Type -AssemblyName System.Net.Http
  Log 'assemblies loaded'
} catch {
  Log ('assembly load failed: ' + $_.Exception.Message)
  exit
}

# ---------- 配置 ----------
$script:Config = $null
try {
  if (Test-Path $script:ConfigFile) {
    $cfgText = [System.IO.File]::ReadAllText($script:ConfigFile, [System.Text.Encoding]::UTF8)
    if ($cfgText.Trim()) { $script:Config = $cfgText | ConvertFrom-Json }
  }
} catch { Log ('config parse failed: ' + $_.Exception.Message) }
if (-not $script:Config) {
  $script:Config = [pscustomobject]@{ settings = [pscustomobject]@{ alwaysOnTop = $true }; petBounds = $null }
}

function Save-Config {
  try {
    $json = $script:Config | ConvertTo-Json -Depth 8
    [System.IO.File]::WriteAllText($script:ConfigFile, $json, (New-Object System.Text.UTF8Encoding($false)))
  } catch { Log ('config save failed: ' + $_.Exception.Message) }
}

function Get-AlwaysOnTop {
  try { if ($null -ne $script:Config.settings.alwaysOnTop) { return [bool]$script:Config.settings.alwaysOnTop } } catch { }
  return $true
}

function Set-AlwaysOnTop([bool]$value) {
  try { $script:Config.settings.alwaysOnTop = $value } catch { }
  if ($script:PetWin) { try { $script:PetWin.Topmost = $value } catch { } }
  try { $script:TrayPin.Checked = $value } catch { }
  Save-Config
}

function Save-PetBounds {
  try {
    $b = [pscustomobject]@{ x = [int]$script:PetWin.Left; y = [int]$script:PetWin.Top; width = $script:PET_W; height = $script:PET_H }
    $script:Config | Add-Member -NotePropertyName petBounds -NotePropertyValue $b -Force
    Save-Config
  } catch { }
}

# ---------- 素材 ----------
$script:Frames = @()
try {
  $dir = Join-Path $script:Proj 'assets\frames'
  $files = @(Get-ChildItem -Path $dir -Filter 'frame-*.png' | Sort-Object Name)
  foreach ($f in $files) {
    $bi = New-Object System.Windows.Media.Imaging.BitmapImage
    $bi.BeginInit()
    $bi.CacheOption = [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad
    $bi.CreateOptions = [System.Windows.Media.Imaging.BitmapCreateOptions]::IgnoreImageCache
    $bi.UriSource = New-Object System.Uri($f.FullName)
    $bi.EndInit()
    $bi.Freeze()
    $script:Frames += $bi
  }
  Log ('frames loaded: ' + $script:Frames.Count)
} catch { Log ('frames failed: ' + $_.Exception.Message) }

# 休息态帧序列（睡觉视频）
$script:RestFrames = @()
try {
  $rdir = Join-Path $script:Proj 'assets\frames-rest'
  if (Test-Path $rdir) {
    $rfiles = @(Get-ChildItem -Path $rdir -Filter 'frame-*.png' | Sort-Object Name)
    foreach ($f in $rfiles) {
      $bi = New-Object System.Windows.Media.Imaging.BitmapImage
      $bi.BeginInit()
      $bi.CacheOption = [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad
      $bi.CreateOptions = [System.Windows.Media.Imaging.BitmapCreateOptions]::IgnoreImageCache
      $bi.UriSource = New-Object System.Uri($f.FullName)
      $bi.EndInit()
      $bi.Freeze()
      $script:RestFrames += $bi
    }
  }
  Log ('rest frames loaded: ' + $script:RestFrames.Count)
} catch { Log ('rest frames failed: ' + $_.Exception.Message) }

$script:Quotes = @()
try {
  $qf = Join-Path $script:Proj 'assets\quotes.txt'
  if (Test-Path $qf) {
    $script:Quotes = @(Get-Content -Path $qf -Encoding UTF8 | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne '' })
  }
  Log ('quotes loaded: ' + $script:Quotes.Count)
} catch { Log ('quotes failed: ' + $_.Exception.Message) }

function Read-TextSmart([string]$path) {
  $bytes = [System.IO.File]::ReadAllBytes($path)
  $utf8 = [System.Text.Encoding]::UTF8.GetString($bytes)
  if ($utf8.IndexOf([char]0xFFFD) -ge 0) {
    try { return [System.Text.Encoding]::GetEncoding(54936).GetString($bytes) } catch { }
  }
  return $utf8
}

# ---------- WPF 宠物窗 ----------
$script:App = New-Object System.Windows.Application
$script:App.ShutdownMode = [System.Windows.ShutdownMode]::OnExplicitShutdown

$script:PetWin = New-Object System.Windows.Window
$script:PetWin.WindowStyle = [System.Windows.WindowStyle]::None
$script:PetWin.AllowsTransparency = $true
$script:PetWin.Background = [System.Windows.Media.Brushes]::Transparent
$script:PetWin.ShowInTaskbar = $false
$script:PetWin.ResizeMode = [System.Windows.ResizeMode]::NoResize
$script:PetWin.Topmost = (Get-AlwaysOnTop)
$script:PetWin.Width = $script:PET_W
$script:PetWin.Height = $script:PET_H
$script:PetWin.Title = '书签小宠'

$script:Canvas = New-Object System.Windows.Controls.Canvas
$script:Canvas.Width = $script:PET_W
$script:Canvas.Height = $script:PET_H
$script:Canvas.Background = [System.Windows.Media.Brushes]::Transparent

$script:PetImg = New-Object System.Windows.Controls.Image
$script:PetImg.Width = $script:PET_W
$script:PetImg.Height = 140
[System.Windows.Controls.Canvas]::SetLeft($script:PetImg, 0)
[System.Windows.Controls.Canvas]::SetTop($script:PetImg, 26)
if ($script:Frames.Count -gt 0) { $script:PetImg.Source = $script:Frames[0] }

# 休息态叠加层：与待机层交叉淡入，避免姿态硬切
$script:RestImg = New-Object System.Windows.Controls.Image
$script:RestImg.Width = $script:PET_W
$script:RestImg.Height = 140
$script:RestImg.Opacity = 0
$script:RestImg.IsHitTestVisible = $false
[System.Windows.Controls.Canvas]::SetLeft($script:RestImg, 0)
[System.Windows.Controls.Canvas]::SetTop($script:RestImg, 26)
if ($script:RestFrames.Count -gt 0) { $script:RestImg.Source = $script:RestFrames[0] }

$script:Bubble = New-Object System.Windows.Controls.Border
$script:Bubble.CornerRadius = New-Object System.Windows.CornerRadius(11)
$script:Bubble.BorderThickness = New-Object System.Windows.Thickness(1)
$script:Bubble.Padding = New-Object System.Windows.Thickness(8, 5, 8, 5)
$script:Bubble.Width = 150
$script:Bubble.Opacity = 0
$script:BubbleBg = New-Object System.Windows.Media.SolidColorBrush([System.Windows.Media.Color]::FromArgb(246, 255, 255, 255))
$script:BubbleEdge = New-Object System.Windows.Media.SolidColorBrush([System.Windows.Media.Color]::FromArgb(255, 231, 198, 155))
$script:QuoteBg = New-Object System.Windows.Media.SolidColorBrush([System.Windows.Media.Color]::FromArgb(248, 255, 251, 238))
$script:QuoteEdge = New-Object System.Windows.Media.SolidColorBrush([System.Windows.Media.Color]::FromArgb(255, 240, 217, 168))
$script:Bubble.Background = $script:BubbleBg
$script:Bubble.BorderBrush = $script:BubbleEdge

$script:BubbleText = New-Object System.Windows.Controls.TextBlock
$script:BubbleText.TextWrapping = [System.Windows.TextWrapping]::Wrap
$script:BubbleText.TextAlignment = [System.Windows.TextAlignment]::Center
$script:BubbleText.FontSize = 11
$script:BubbleText.LineHeight = 15
$script:BubbleText.FontFamily = New-Object System.Windows.Media.FontFamily('Microsoft YaHei UI, Microsoft YaHei, Segoe UI')
$script:BubbleText.Foreground = New-Object System.Windows.Media.SolidColorBrush([System.Windows.Media.Color]::FromArgb(255, 74, 63, 56))
$script:Bubble.Child = $script:BubbleText

[System.Windows.Controls.Canvas]::SetLeft($script:Bubble, 2)
[System.Windows.Controls.Canvas]::SetTop($script:Bubble, 2)
[void]$script:Canvas.Children.Add($script:Bubble)
[void]$script:Canvas.Children.Add($script:PetImg)
[void]$script:Canvas.Children.Add($script:RestImg)
$script:PetWin.Content = $script:Canvas

# 位置
try {
  $wa = [System.Windows.SystemParameters]::WorkArea
  $left = $wa.Right - $script:PET_W - 28
  $top = $wa.Bottom - $script:PET_H - 28
  $saved = $script:Config.petBounds
  if ($saved -and $null -ne $saved.x) { $left = [double]$saved.x; $top = [double]$saved.y }
  $minL = $wa.Left - $script:PET_W + 30
  $maxL = $wa.Right - 30
  $minT = $wa.Top - $script:PET_H + 30
  $maxT = $wa.Bottom - 30
  if ($left -lt $minL) { $left = $minL }
  if ($left -gt $maxL) { $left = $maxL }
  if ($top -lt $minT) { $top = $minT }
  if ($top -gt $maxT) { $top = $maxT }
  $script:PetWin.Left = $left
  $script:PetWin.Top = $top
} catch { Log ('position failed: ' + $_.Exception.Message) }

# 帧动画 + 待机/休息状态机
$script:FrameIdx = 0
$script:RestIdx = 0
$script:FrameAcc = 0
$script:RestAcc = 0
$script:TickMs = 40
$script:RestMode = $false
$script:LastActive = [DateTime]::Now
$script:RestAfterMs = 40000
try { if ($env:PET_REST_AFTER) { $script:RestAfterMs = [int]$env:PET_REST_AFTER } } catch { }

# 交叉淡入用计时器逐帧推进透明度（WPF 动画时钟在截图路径下不可靠）
$script:RestOpacity = 0.0
$script:FadeTarget = 0.0

function Set-RestOverlay([double]$target) {
  $script:FadeTarget = [Math]::Max(0.0, [Math]::Min(1.0, $target))
}

function Enter-Rest {
  if ($script:RestMode -or $script:RestFrames.Count -eq 0) { return }
  $script:RestMode = $true
  $script:RestIdx = 0
  $script:RestAcc = 0
  $script:RestImg.Source = $script:RestFrames[0]
  Set-RestOverlay 1
  if ($script:Bubble.Opacity -lt 0.5) { Show-Bubble 'Zzz…' $false 2200 }
  Log 'pet entered rest'
}

function Touch-Pet {
  $script:LastActive = [DateTime]::Now
  if ($script:RestMode) {
    $script:RestMode = $false
    Set-RestOverlay 0
    $script:FrameAcc = 0
    Log 'pet woke up'
  }
}

$script:AnimTimer = New-Object System.Windows.Threading.DispatcherTimer
$script:AnimTimer.Interval = [TimeSpan]::FromMilliseconds($script:TickMs)
$script:AnimTimer.Add_Tick({
    # 待机序列 12fps
    $script:FrameAcc += $script:TickMs
    $idleStep = 1000.0 / 12.0
    if ($script:FrameAcc -ge $idleStep -and $script:Frames.Count -gt 1) {
      $script:FrameAcc -= $idleStep
      $script:FrameIdx = ($script:FrameIdx + 1) % $script:Frames.Count
      $script:PetImg.Source = $script:Frames[$script:FrameIdx]
    }
    # 交叉淡入（约 280ms 完成）：休息层渐显的同时待机层渐隐，
    # 否则休息帧上半部的透明区域会透出待机姿态形成重影
    if ([Math]::Abs($script:RestOpacity - $script:FadeTarget) -gt 0.001) {
      $step = $script:TickMs / 280.0
      if ($script:RestOpacity -lt $script:FadeTarget) {
        $script:RestOpacity = [Math]::Min($script:FadeTarget, $script:RestOpacity + $step)
      } else {
        $script:RestOpacity = [Math]::Max($script:FadeTarget, $script:RestOpacity - $step)
      }
      $script:RestImg.Opacity = $script:RestOpacity
      $script:PetImg.Opacity = 1.0 - $script:RestOpacity
    }
    # 休息序列 10fps（只在休息/淡出时推进）
    if ($script:RestFrames.Count -gt 1 -and $script:RestOpacity -gt 0.02) {
      $script:RestAcc += $script:TickMs
      $restStep = 1000.0 / 10.0
      if ($script:RestAcc -ge $restStep) {
        $script:RestAcc -= $restStep
        $script:RestIdx = ($script:RestIdx + 1) % $script:RestFrames.Count
        $script:RestImg.Source = $script:RestFrames[$script:RestIdx]
      }
    }
    # 无操作超时 -> 睡觉
    if (-not $script:RestMode -and $script:RestFrames.Count -gt 0) {
      if (([DateTime]::Now - $script:LastActive).TotalMilliseconds -gt $script:RestAfterMs) { Enter-Rest }
    }
  })

# 气泡
$script:BubbleTimer = $null
function Show-Bubble([string]$text, [bool]$quote, [int]$ms = 5200) {
  if (-not $text) { return }
  try {
    $script:BubbleText.Text = $text
    if ($quote) {
      $script:Bubble.Background = $script:QuoteBg
      $script:Bubble.BorderBrush = $script:QuoteEdge
    } else {
      $script:Bubble.Background = $script:BubbleBg
      $script:Bubble.BorderBrush = $script:BubbleEdge
    }
    $script:Bubble.Opacity = 1
    if ($script:BubbleTimer) { $script:BubbleTimer.Stop() }
    $t = New-Object System.Windows.Threading.DispatcherTimer
    $t.Interval = [TimeSpan]::FromMilliseconds($ms)
    $t.Add_Tick({
        param($s, $e)
        $s.Stop()
        $script:Bubble.Opacity = 0
      })
    $t.Start()
    $script:BubbleTimer = $t
  } catch { Log ('bubble failed: ' + $_.Exception.Message) }
}

# 金句定时
$script:QuoteTimer = $null
function Schedule-Quote([int]$delayMs) {
  $t = New-Object System.Windows.Threading.DispatcherTimer
  $t.Interval = [TimeSpan]::FromMilliseconds($delayMs)
  $t.Add_Tick({
      param($s, $e)
      $s.Stop()
      if ($script:Quotes.Count -gt 0) {
        $idx = Get-Random -Minimum 0 -Maximum $script:Quotes.Count
        Show-Bubble ([string]$script:Quotes[$idx]) $true
      }
      Schedule-Quote (Get-Random -Minimum 28000 -Maximum 60000)
    })
  $t.Start()
  $script:QuoteTimer = $t
}

# 宠物交互：拖拽移动 / 双击开面板 / 拖放收藏
$script:PetImg.Add_MouseMove({
    param($s, $e)
    Touch-Pet
  })

$script:PetImg.Add_MouseLeftButtonDown({
    param($s, $e)
    Touch-Pet
    if ($e.ClickCount -ge 2) {
      $e.Handled = $true
      Show-Panel 'search'
      return
    }
    try { $script:PetWin.DragMove() } catch { }
    Save-PetBounds
  })

$script:PetWin.Add_MouseRightButtonUp({
    param($s, $e)
    $e.Handled = $true
    Touch-Pet
    Show-PetMenu
  })

$script:PetWin.AllowDrop = $true
$script:PetWin.Add_DragOver({
    param($s, $e)
    Touch-Pet
    $e.Effects = [System.Windows.DragDropEffects]::Copy
    $e.Handled = $true
  })

$script:PetWin.Add_Drop({
    param($s, $e)
    $e.Handled = $true
    Touch-Pet
    Handle-Drop $e
  })

function Handle-Drop($e) {
  try {
    if ($e.Data.GetDataPresent([System.Windows.DataFormats]::FileDrop)) {
      $paths = $e.Data.GetData([System.Windows.DataFormats]::FileDrop)
      foreach ($p in $paths) {
        if ($p -match '\.(html|htm)$') {
          $text = Read-TextSmart $p
          Send-Event 'pet:import' @{ text = $text; name = (Split-Path -Leaf $p) }
          return
        }
      }
      Show-Bubble '只支持拖入书签 HTML 文件' $false
      return
    }
    $url = ''
    if ($e.Data.GetDataPresent('UniformResourceLocatorW')) { $url = [string]$e.Data.GetData('UniformResourceLocatorW') }
    if (-not $url -and $e.Data.GetDataPresent([System.Windows.DataFormats]::Text)) { $url = [string]$e.Data.GetData([System.Windows.DataFormats]::Text) }
    if (-not $url -and $e.Data.GetDataPresent('UniformResourceLocator')) { $url = [string]$e.Data.GetData('UniformResourceLocator') }
    $url = $url.Trim()
    if (-not $url) { return }
    Send-Event 'pet:add' @{ url = $url }
  } catch { Log ('drop failed: ' + $_.Exception.Message) }
}

function Show-PetMenu {
  try {
    $menu = New-Object System.Windows.Controls.ContextMenu
    $i1 = New-Object System.Windows.Controls.MenuItem
    $i1.Header = '搜索网站标签'
    $i1.Add_Click({ Show-Panel 'search' })
    $i2 = New-Object System.Windows.Controls.MenuItem
    $i2.Header = '管理我的标签'
    $i2.Add_Click({ Show-Panel 'manage' })
    $i3 = New-Object System.Windows.Controls.MenuItem
    $i3.Header = '宠物始终置顶'
    $i3.IsCheckable = $true
    $i3.IsChecked = (Get-AlwaysOnTop)
    $i3.Add_Click({ param($s, $e) Set-AlwaysOnTop ([bool]$s.IsChecked) })
    $i4 = New-Object System.Windows.Controls.MenuItem
    $i4.Header = '导入书签 HTML…'
    $i4.Add_Click({ Show-Panel 'manage'; Send-Event 'pet:importPick' @{} })
    $i5 = New-Object System.Windows.Controls.MenuItem
    $i5.Header = '导出书签 HTML…'
    $i5.Add_Click({ Show-Panel 'manage'; Send-Event 'pet:exportPick' @{} })
    $i6 = New-Object System.Windows.Controls.MenuItem
    $i6.Header = '退出'
    $i6.Add_Click({ Shutdown-App })
    [void]$menu.Items.Add($i1)
    [void]$menu.Items.Add($i2)
    [void]$menu.Items.Add($i3)
    [void]$menu.Items.Add((New-Object System.Windows.Controls.Separator))
    [void]$menu.Items.Add($i4)
    [void]$menu.Items.Add($i5)
    [void]$menu.Items.Add((New-Object System.Windows.Controls.Separator))
    [void]$menu.Items.Add($i6)
    $menu.PlacementTarget = $script:PetWin
    $menu.IsOpen = $true
  } catch { Log ('menu failed: ' + $_.Exception.Message) }
}

# ---------- 面板窗（WinForms + WebView2） ----------
$script:Panel = New-Object System.Windows.Forms.Form
$script:Panel.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
$script:Panel.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
$script:Panel.ShowInTaskbar = $false
$script:Panel.BackColor = [System.Drawing.Color]::FromArgb(255, 253, 252, 255)
$script:Panel.Text = '书签小宠'
$script:Panel.Width = 680
$script:Panel.Height = 502
$script:Panel.Location = New-Object System.Drawing.Point(-20000, -20000)

$script:Ctl = New-Object Microsoft.Web.WebView2.WinForms.WebView2
$script:Ctl.Dock = [System.Windows.Forms.DockStyle]::Fill
$script:Panel.Controls.Add($script:Ctl)

function Set-RoundedRegion([System.Windows.Forms.Form]$f, [int]$radius) {
  try {
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $radius * 2
    $w = $f.Width - 1
    $h = $f.Height - 1
    $path.AddArc(0, 0, $d, $d, 180, 90)
    $path.AddArc($w - $d, 0, $d, $d, 270, 90)
    $path.AddArc($w - $d, $h - $d, $d, $d, 0, 90)
    $path.AddArc(0, $h - $d, $d, $d, 90, 90)
    $path.CloseFigure()
    $f.Region = New-Object System.Drawing.Region($path)
  } catch { Log ('region failed: ' + $_.Exception.Message) }
}

$script:PanelMode = 'search'
$script:PanelVisible = $false
$script:Core = $null
$script:PageReady = $false

function Send-Event([string]$name, $payload) {
  if (-not $script:Core) { return }
  try {
    $obj = @{ kind = 'event'; name = $name; payload = $payload }
    $script:Core.PostWebMessageAsJson(($obj | ConvertTo-Json -Compress -Depth 6))
  } catch { Log ('event ' + $name + ' failed: ' + $_.Exception.Message) }
}

function Show-Panel([string]$mode) {
  $m = 'search'
  if ($mode -eq 'manage') { $m = 'manage' }
  try {
    $w = 680
    $h = 502
    if ($m -eq 'manage') { $w = 720; $h = 568 }
    $script:PanelMode = $m
    $script:Panel.Size = New-Object System.Drawing.Size($w, $h)
    Set-RoundedRegion $script:Panel 16
    $wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
    $petL = [int]$script:PetWin.Left
    $petT = [int]$script:PetWin.Top
    $x = $petL + 80
    $y = $petT - $h + 40
    if ($x + $w -gt $wa.Right) { $x = $wa.Right - $w - 12 }
    if ($x -lt $wa.Left) { $x = $wa.Left + 12 }
    if ($y -lt $wa.Top) { $y = $wa.Top + 12 }
    if ($y + $h -gt $wa.Bottom) { $y = $wa.Bottom - $h - 12 }
    $script:Panel.Location = New-Object System.Drawing.Point($x, $y)
    $script:Panel.Show()
    $script:Panel.Activate()
    $script:PanelVisible = $true
    Send-Event 'panel:mode' $m
    Log ('panel shown: ' + $m)
  } catch { Log ('show panel failed: ' + $_.Exception.Message) }
}

function Hide-Panel {
  try {
    $script:PanelVisible = $false
    $script:Panel.Hide()
    $script:Panel.Location = New-Object System.Drawing.Point(-20000, -20000)
    Log 'panel hidden'
  } catch { Log ('hide panel failed: ' + $_.Exception.Message) }
}

# ---------- 预备脚本（注入页面） ----------
function Get-PreludeScript {
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.AppendLine('window.__miniErrors = [];')
  [void]$sb.AppendLine('window.addEventListener("error", function (e) { try { window.__miniErrors.push(String(e.message)); } catch (x) {} });')
  [void]$sb.AppendLine('window.addEventListener("unhandledrejection", function (e) { try { window.__miniErrors.push("rej:" + String(e.reason)); } catch (x) {} });')
  [void]$sb.AppendLine('window.__miniModules = {};')
  [void]$sb.AppendLine('window.__miniDefine = function(n,f){ window.__miniModules[n]=f; };')
  $mods = @(
    @{ name = 'url-util'; path = 'shared\url-util.js' },
    @{ name = 'bookmark-html'; path = 'shared\bookmark-html.js' },
    @{ name = 'classifier'; path = 'shared\classifier.js' },
    @{ name = 'keyword-fetcher'; path = 'shared\keyword-fetcher.js' }
  )
  foreach ($m in $mods) {
    $src = [System.IO.File]::ReadAllText((Join-Path $script:Proj $m.path), [System.Text.Encoding]::UTF8)
    [void]$sb.Append("window.__miniDefine('" + $m.name + "', function (module, exports, require) {")
    [void]$sb.Append($src)
    [void]$sb.AppendLine('});')
  }
  $pre = [System.IO.File]::ReadAllText((Join-Path $script:AppDir 'prelude.js'), [System.Text.Encoding]::UTF8)
  [void]$sb.Append($pre)
  $extra = Join-Path $script:AppDir 'extra.js'
  if (Test-Path $extra) {
    [void]$sb.AppendLine(';')
    [void]$sb.Append([System.IO.File]::ReadAllText($extra, [System.Text.Encoding]::UTF8))
  }
  return $sb.ToString()
}

# ---------- 宿主页面：把预置脚本内联进 panel.html ----------
function New-HostPage {
  $html = [System.IO.File]::ReadAllText($script:PanelFile, [System.Text.Encoding]::UTF8)
  $srcDir = Join-Path $script:Proj 'src'
  $baseUri = (New-Object System.Uri(($srcDir + '\'))).AbsoluteUri
  $html = $html.Replace('<head>', ('<head>' + "`r`n  " + '<base href="' + $baseUri + '">'))
  $prelude = Get-PreludeScript
  $tag = '<script src="panel.js"></script>'
  $inject = '<script>' + "`r`n" + $prelude + "`r`n" + '</script>' + "`r`n  " + $tag
  $idx = $html.LastIndexOf($tag)
  if ($idx -ge 0) {
    $html = $html.Remove($idx, $tag.Length).Insert($idx, $inject)
  } else {
    $html = $html.Replace('</body>', ($inject + "`r`n" + '</body>'))
  }
  $outFile = Join-Path $srcDir 'panel.host.html'
  try {
    [System.IO.File]::WriteAllText($outFile, $html, (New-Object System.Text.UTF8Encoding($false)))
  } catch {
    $outDir = Join-Path $env:LOCALAPPDATA 'bookmark-pet-mini'
    if (-not (Test-Path $outDir)) { New-Item -ItemType Directory -Path $outDir -Force | Out-Null }
    $outFile = Join-Path $outDir 'panel.host.html'
    [System.IO.File]::WriteAllText($outFile, $html, (New-Object System.Text.UTF8Encoding($false)))
  }
  return $outFile
}

# ---------- 消息桥 ----------
$script:MsgQueue = New-Object 'System.Collections.Concurrent.ConcurrentQueue[string]'
$script:HttpPending = New-Object System.Collections.ArrayList
$script:DragOffX = 0
$script:DragOffY = 0

$handler = New-Object System.Net.Http.HttpClientHandler
$handler.AutomaticDecompression = [System.Net.DecompressionMethods]::GZip -bor [System.Net.DecompressionMethods]::Deflate
$handler.AllowAutoRedirect = $true
$script:HttpClient = New-Object System.Net.Http.HttpClient($handler)
$script:HttpClient.Timeout = [TimeSpan]::FromSeconds(14)
$script:HttpClient.DefaultRequestHeaders.TryAddWithoutValidation('User-Agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36') | Out-Null

function Reply([string]$id, [bool]$ok, $data, [string]$err) {
  if (-not $script:Core) { return }
  try {
    $obj = $null
    if ($ok) { $obj = @{ kind = 'reply'; id = $id; ok = $true; data = $data } }
    else { $obj = @{ kind = 'reply'; id = $id; ok = $false; error = $err } }
    $json = $obj | ConvertTo-Json -Compress -Depth 12
    $script:Core.PostWebMessageAsJson($json)
  } catch { Log ('reply failed: ' + $_.Exception.Message) }
}

function Read-BookmarksText {
  try {
    if (Test-Path $script:BookmarksFile) {
      return [System.IO.File]::ReadAllText($script:BookmarksFile, [System.Text.Encoding]::UTF8)
    }
  } catch { Log ('read bookmarks failed: ' + $_.Exception.Message) }
  return '{"version":1,"bookmarks":[],"rules":{}}'
}

function Write-BookmarksText([string]$json) {
  try {
    [System.IO.File]::WriteAllText($script:BookmarksFile, $json, (New-Object System.Text.UTF8Encoding($false)))
  } catch { Log ('write bookmarks failed: ' + $_.Exception.Message) }
}

function Start-Http([string]$id, [string]$url) {
  try {
    $uri = New-Object System.Uri($url)
  } catch { Reply $id $false $null '网址无效'; return }
  try {
    $req = New-Object System.Net.Http.HttpRequestMessage ([System.Net.Http.HttpMethod]::Get), $uri
    $req.Headers.TryAddWithoutValidation('Accept', 'text/html,application/xhtml+xml') | Out-Null
    $req.Headers.TryAddWithoutValidation('Accept-Language', 'zh-CN,zh;q=0.9,en;q=0.8') | Out-Null
    $task = $script:HttpClient.SendAsync($req)
    $item = @{ id = $id; task = $task; stage = 'send'; resp = $null; at = (Get-Date) }
    [void]$script:HttpPending.Add($item)
  } catch { Reply $id $false $null ([string]$_.Exception.Message) }
}

function Poll-Http {
  if ($script:HttpPending.Count -eq 0) { return }
  for ($i = $script:HttpPending.Count - 1; $i -ge 0; $i--) {
    if ($i -ge $script:HttpPending.Count) { continue }
    $it = $script:HttpPending[$i]
    try {
      if ($it.stage -eq 'send') {
        if (-not $it.task.IsCompleted) {
          if (((Get-Date) - $it.at).TotalSeconds -gt 15) {
            Reply $it.id $false $null 'timeout'
            $script:HttpPending.RemoveAt($i)
          }
          continue
        }
        if ($it.task.IsFaulted) {
          Reply $it.id $false $null ([string]$it.task.Exception.GetBaseException().Message)
          $script:HttpPending.RemoveAt($i)
          continue
        }
        $it.resp = $it.task.Result
        $it.stage = 'body'
        $it.task = $it.resp.Content.ReadAsStringAsync()
        continue
      }
      if (-not $it.task.IsCompleted) { continue }
      if ($it.task.IsFaulted) {
        Reply $it.id $false $null ([string]$it.task.Exception.GetBaseException().Message)
        $script:HttpPending.RemoveAt($i)
        continue
      }
      $body = [string]$it.task.Result
      $ct = ''
      try { $ct = [string]$it.resp.Content.Headers.ContentType.MediaType } catch { }
      $status = 200
      try { $status = [int]$it.resp.StatusCode } catch { }
      $finalUrl = ''
      try { $finalUrl = [string]$it.resp.RequestMessage.RequestUri } catch { }
      Reply $it.id $true @{ status = $status; contentType = $ct; body = $body; finalUrl = $finalUrl }
      $script:HttpPending.RemoveAt($i)
    } catch {
      try { Reply $it.id $false $null ([string]$_.Exception.Message) } catch { }
      try { $script:HttpPending.RemoveAt($i) } catch { }
    }
  }
}

function Handle-Message([string]$raw) {
  $msg = $null
  try { $msg = $raw | ConvertFrom-Json } catch { return }
  if (-not $msg) { return }
  if ($msg.kind -ne 'call') { return }
  $id = [string]$msg.id
  $method = [string]$msg.method
  $payload = $msg.payload
  try {
    switch ($method) {
      'data.load' {
        Reply $id $true @{ bookmarksText = (Read-BookmarksText); configText = (Read-ConfigText) }
        break
      }
      'data.save' {
        Write-BookmarksText ([string]$payload.json)
        Reply $id $true @{}
        break
      }
      'settings.save' {
        if ($null -ne $payload.alwaysOnTop) { Set-AlwaysOnTop ([bool]$payload.alwaysOnTop) }
        Reply $id $true @{}
        break
      }
      'http.fetch' {
        Start-Http $id ([string]$payload.url)
        break
      }
      'dialog.openHtml' {
        $dlg = New-Object System.Windows.Forms.OpenFileDialog
        $dlg.Title = '选择浏览器导出的书签 HTML'
        $dlg.Filter = 'HTML 书签文件 (*.html;*.htm)|*.html;*.htm|所有文件 (*.*)|*.*'
        $res = $dlg.ShowDialog($script:Panel)
        if ($res -ne [System.Windows.Forms.DialogResult]::OK) {
          Reply $id $true @{ canceled = $true }
          break
        }
        $text = Read-TextSmart $dlg.FileName
        Reply $id $true @{ canceled = $false; text = $text; name = (Split-Path -Leaf $dlg.FileName) }
        break
      }
      'dialog.saveHtml' {
        $dlg = New-Object System.Windows.Forms.SaveFileDialog
        $dlg.Title = '导出书签 HTML'
        $dlg.Filter = 'HTML 书签文件 (*.html)|*.html'
        $dlg.FileName = '书签小宠-导出.html'
        $res = $dlg.ShowDialog($script:Panel)
        if ($res -ne [System.Windows.Forms.DialogResult]::OK) {
          Reply $id $true @{ canceled = $true }
          break
        }
        [System.IO.File]::WriteAllText($dlg.FileName, [string]$payload.html, (New-Object System.Text.UTF8Encoding($false)))
        Reply $id $true @{ canceled = $false; filePath = $dlg.FileName; count = [int]$payload.count }
        break
      }
      'file.readText' {
        $text = Read-TextSmart ([string]$payload.path)
        Reply $id $true @{ text = $text; name = (Split-Path -Leaf ([string]$payload.path)) }
        break
      }
      'shell.open' {
        Start-Process ([string]$payload.url) | Out-Null
        Reply $id $true @{}
        break
      }
      'pet.say' {
        Show-Bubble ([string]$payload.text) $false
        Reply $id $true @{}
        break
      }
      'window.setTopmost' {
        Set-AlwaysOnTop ([bool]$payload.value)
        Reply $id $true @{}
        break
      }
      'quotes.read' {
        Reply $id $true @{ lines = @($script:Quotes) }
        break
      }
      'frames.meta' {
        Reply $id $true @{ fps = 12; count = $script:Frames.Count }
        break
      }
      'panel.open' {
        Show-Panel ([string]$payload.mode)
        Reply $id $true @{}
        break
      }
      'panel.close' {
        Hide-Panel
        Reply $id $true @{}
        break
      }
      'panel.dragStart' {
        try {
          $script:DragOffX = [int]$script:Panel.Left - [int]$payload.sx
          $script:DragOffY = [int]$script:Panel.Top - [int]$payload.sy
        } catch { }
        Reply $id $true @{}
        break
      }
      'panel.dragMove' {
        try {
          $script:Panel.Location = New-Object System.Drawing.Point(([int]$payload.sx + $script:DragOffX), ([int]$payload.sy + $script:DragOffY))
        } catch { }
        break
      }
      'app.quit' {
        Reply $id $true @{}
        Shutdown-App
        break
      }
      default {
        Reply $id $false $null ('未实现的方法: ' + $method)
      }
    }
  } catch {
    Log ('handle ' + $method + ' failed: ' + $_.Exception.Message)
    Reply $id $false $null ([string]$_.Exception.Message)
  }
}

function Read-ConfigText {
  try {
    if (Test-Path $script:ConfigFile) { return [System.IO.File]::ReadAllText($script:ConfigFile, [System.Text.Encoding]::UTF8) }
  } catch { }
  return '{"settings":{"alwaysOnTop":true}}'
}

function Step-Bridge {
  $msg = ''
  $guard = 0
  while ($guard -lt 40) {
    $guard++
    $ok = $false
    try { $ok = $script:MsgQueue.TryDequeue([ref]$msg) } catch { $ok = $false }
    if (-not $ok) { break }
    Handle-Message $msg
  }
  Poll-Http
}

$script:BridgeTimer = New-Object System.Windows.Threading.DispatcherTimer
$script:BridgeTimer.Interval = [TimeSpan]::FromMilliseconds(30)
$script:BridgeTimer.Add_Tick({ Step-Bridge })

# ---------- WebView2 初始化（分阶段轮询） ----------
$script:InitStage = 0
$script:EnvTask = $null
$script:CtlTask = $null
$script:InjectTask = $null

function Step-Init {
  try {
    if ($script:InitStage -eq 0) {
      if (-not $script:EnvTask) {
        # --no-sandbox：与 Electron 版同因（部分受限/沙箱化 Windows 环境会拦截 Chromium 子进程）
        $browserArgs = '--no-sandbox'
        $opts = [Microsoft.Web.WebView2.Core.CoreWebView2EnvironmentOptions]::new($browserArgs, $null, $null, $false, $null)
        $script:EnvTask = [Microsoft.Web.WebView2.Core.CoreWebView2Environment]::CreateAsync($null, $script:WvDataDir, $opts)
        return
      }
      if (-not $script:EnvTask.IsCompleted) { return }
      if ($script:EnvTask.IsFaulted) {
        Log ('env failed: ' + $script:EnvTask.Exception.GetBaseException().Message)
        $script:InitTimer.Stop()
        return
      }
      $script:WvEnv = $script:EnvTask.Result
      Log 'webview env ready'
      $script:InitStage = 1
      return
    }
    if ($script:InitStage -eq 1) {
      if (-not $script:CtlTask) {
        $script:CtlTask = $script:Ctl.EnsureCoreWebView2Async($script:WvEnv)
        return
      }
      if (-not $script:CtlTask.IsCompleted) { return }
      if ($script:CtlTask.IsFaulted) {
        Log ('controller failed: ' + $script:CtlTask.Exception.GetBaseException().Message)
        $script:InitTimer.Stop()
        return
      }
      $script:Core = $script:Ctl.CoreWebView2
      Log ('core ready, browser = ' + $script:Core.Environment.BrowserVersionString)
      try {
        $script:Core.Settings.AreDefaultContextMenusEnabled = $false
        $script:Core.Settings.AreDevToolsEnabled = $false
        $script:Core.Settings.IsStatusBarEnabled = $false
        $script:Core.Settings.IsZoomControlEnabled = $false
        $script:Core.Settings.AreBrowserAcceleratorKeysEnabled = $false
      } catch { Log ('settings failed: ' + $_.Exception.Message) }
      try {
        $script:MsgHandler = [System.EventHandler[Microsoft.Web.WebView2.Core.CoreWebView2WebMessageReceivedEventArgs]] {
          param($s, $evt)
          $txt = ''
          try { $txt = [string]$evt.Message } catch { }
          if (-not $txt) { try { $txt = [string]$evt.TryGetWebMessageAsString() } catch { } }
          if (-not $txt) { try { $txt = [string]$evt.WebMessageAsJson } catch { } }
          if ($txt) { try { $script:MsgQueue.Enqueue($txt) } catch { } }
        }
        $script:Core.add_WebMessageReceived($script:MsgHandler)
        Log 'message handler attached'
      } catch { Log ('message handler failed: ' + $_.Exception.Message) }
      try {
        $script:NavHandler = [System.EventHandler[Microsoft.Web.WebView2.Core.CoreWebView2NavigationCompletedEventArgs]] {
          param($s, $evt)
          if ($evt.IsSuccess) {
            $script:PageDocReady = $true
          } else {
            $code = 0
            try { $code = [int]$evt.WebErrorStatus } catch { }
            Log ('navigation failed: code=' + $code + ' status=' + $evt.WebErrorStatus)
          }
        }
        $script:Core.add_NavigationCompleted($script:NavHandler)
        $script:StartHandler = [System.EventHandler[Microsoft.Web.WebView2.Core.CoreWebView2NavigationStartingEventArgs]] {
          param($s, $evt)
          Log ('nav starting: ' + $evt.Uri)
        }
        $script:Core.add_NavigationStarting($script:StartHandler)
      } catch { Log ('nav handler failed: ' + $_.Exception.Message) }
      $script:InitStage = 2
      return
    }
    if ($script:InitStage -eq 2) {
      if (-not $script:HostPageMade) {
        $script:HostPage = New-HostPage
        $script:HostPageMade = $true
        Log ('host page: ' + $script:HostPage)
      }
      $uri = (New-Object System.Uri($script:HostPage)).AbsoluteUri
      Log ('navigate: ' + $uri)
      $script:Core.Navigate($uri)
      $script:InitStage = 3
      return
    }
    if ($script:InitStage -eq 3) {
      if (-not $script:PageDocReady) { return }
      $script:InitStage = 4
      $script:InitTimer.Stop()
      Log 'page ready'
      Send-Event 'boot' @{ mode = $script:PanelMode }
      if ($script:SmokeFlag) { Start-SmokeCapture }
    }
  } catch {
    Log ('init stage ' + $script:InitStage + ' failed: ' + $_.Exception.Message)
  }
}

$script:InitTimer = New-Object System.Windows.Threading.DispatcherTimer
$script:InitTimer.Interval = [TimeSpan]::FromMilliseconds(150)
$script:InitTimer.Add_Tick({ Step-Init })
$script:InitTimer.Start()

# ---------- 托盘 ----------
try {
  $script:Tray = New-Object System.Windows.Forms.NotifyIcon
  $script:Tray.Icon = New-Object System.Drawing.Icon((Join-Path $script:Proj 'assets\icon.ico'))
  $script:Tray.Text = '书签小宠'
  $menu = New-Object System.Windows.Forms.ContextMenuStrip
  $m1 = $menu.Items.Add('搜索网站标签')
  $m1.Add_Click({ Show-Panel 'search' })
  $m2 = $menu.Items.Add('管理我的标签')
  $m2.Add_Click({ Show-Panel 'manage' })
  $m3 = $menu.Items.Add('宠物始终置顶')
  $m3.CheckOnClick = $true
  $m3.Checked = (Get-AlwaysOnTop)
  $script:TrayPin = $m3
  $m3.Add_Click({ param($s, $e) Set-AlwaysOnTop ([bool]$s.Checked) })
  $m4 = $menu.Items.Add('导入书签 HTML…')
  $m4.Add_Click({ Show-Panel 'manage'; Send-Event 'pet:importPick' @{} })
  $m5 = $menu.Items.Add('导出书签 HTML…')
  $m5.Add_Click({ Show-Panel 'manage'; Send-Event 'pet:exportPick' @{} })
  [void]$menu.Items.Add('-')
  $m6 = $menu.Items.Add('退出')
  $m6.Add_Click({ Shutdown-App })
  $script:Tray.ContextMenuStrip = $menu
  $script:Tray.Add_MouseClick({
      param($s, $e)
      if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) { Show-Panel 'search' }
    })
  $script:Tray.Visible = $true
  Log 'tray ready'
} catch { Log ('tray failed: ' + $_.Exception.Message) }

# ---------- 退出 ----------
$script:ShuttingDown = $false
function Shutdown-App {
  if ($script:ShuttingDown) { return }
  $script:ShuttingDown = $true
  Log 'shutdown'
  try { $script:AnimTimer.Stop() } catch { }
  try { $script:InitTimer.Stop() } catch { }
  try { $script:BridgeTimer.Stop() } catch { }
  try { if ($script:BubbleTimer) { $script:BubbleTimer.Stop() } } catch { }
  try { if ($script:QuoteTimer) { $script:QuoteTimer.Stop() } } catch { }
  try { $script:Tray.Visible = $false; $script:Tray.Dispose() } catch { }
  # 不 Dispose WebView2 面板：控制器在忙时 Dispose 可能死锁，进程退出即可释放
  try { $script:Panel.Hide() } catch { }
  try { $script:PetWin.Close() } catch { }
  try { [System.Windows.Forms.Application]::Exit() } catch { }
  try { $script:App.Shutdown() } catch { }
}

# ---------- 烟测 ----------
$script:SmokeFlag = $Smoke.IsPresent
$script:SmokeOut = Join-Path $script:Root 'tests\out'
$script:SmokeTimer = $null

function Capture-PetPng([string]$path) {
  try {
    $script:Canvas.Measure((New-Object System.Windows.Size($script:PET_W, $script:PET_H)))
    $script:Canvas.Arrange((New-Object System.Windows.Rect(0, 0, $script:PET_W, $script:PET_H)))
    $script:Canvas.UpdateLayout()
    $rtb = New-Object System.Windows.Media.Imaging.RenderTargetBitmap($script:PET_W, $script:PET_H, 96, 96, [System.Windows.Media.PixelFormats]::Pbgra32)
    $rtb.Render($script:Canvas)
    $enc = New-Object System.Windows.Media.Imaging.PngBitmapEncoder
    $enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($rtb))
    $fs = New-Object System.IO.FileStream($path, [System.IO.FileMode]::Create)
    $enc.Save($fs)
    $fs.Close()
    Log ('pet png: ' + $path)
  } catch { Log ('pet png failed: ' + $_.Exception.Message) }
}

function Start-SmokeCapture {
  try {
    if (-not (Test-Path $script:SmokeOut)) { New-Item -ItemType Directory -Path $script:SmokeOut -Force | Out-Null }
    Show-Bubble '烟测：双击搜索' $false
    Capture-PetPng (Join-Path $script:SmokeOut 'pet.png')
    # 再截一张休息态：等淡入结束后落盘
    $script:SmokeRestPhase = 0
    $rt = New-Object System.Windows.Threading.DispatcherTimer
    $rt.Interval = [TimeSpan]::FromMilliseconds(1600)
    $rt.Add_Tick({
        param($s, $e)
        if ($script:SmokeRestPhase -eq 0) {
          $script:SmokeRestPhase = 1
          Enter-Rest
          $s.Interval = [TimeSpan]::FromMilliseconds(600)
        } else {
          $s.Stop()
          Log ('rest opacity=' + $script:RestOpacity + ' mode=' + $script:RestMode)
          Capture-PetPng (Join-Path $script:SmokeOut 'pet-rest.png')
        }
      })
    $rt.Start()
    $diag = 'JSON.stringify({api: typeof window.petAPI, errs: (window.__miniErrors||[]).slice(0,3), rows: document.querySelectorAll("#results .row").length, count: (document.getElementById("searchCount")||{}).textContent})'
    try {
      $script:DiagTask = $script:Core.ExecuteScriptAsync($diag)
    } catch { Log ('diag failed: ' + $_.Exception.Message) }
    $script:SmokeStream = New-Object System.IO.FileStream((Join-Path $script:SmokeOut 'panel.png'), [System.IO.FileMode]::Create)
    $script:SmokeTask = $script:Core.CapturePreviewAsync([Microsoft.Web.WebView2.Core.CoreWebView2CapturePreviewImageFormat]::Png, $script:SmokeStream)
    $script:SmokeTimer = New-Object System.Windows.Threading.DispatcherTimer
    $script:SmokeTimer.Interval = [TimeSpan]::FromMilliseconds(400)
    $script:SmokeTimer.Add_Tick({
        if ($script:DiagTask -and $script:DiagTask.IsCompleted -and -not $script:DiagLogged) {
          $script:DiagLogged = $true
          try { Log ('diag: ' + [string]$script:DiagTask.Result) } catch { Log ('diag read failed: ' + $_.Exception.Message) }
        }
        if ($script:SmokeTask -and $script:SmokeTask.IsCompleted) {
          try { $script:SmokeStream.Close() } catch { }
          Log 'panel preview captured'
          $script:SmokeTimer.Stop()
          if ($script:SmokeCalls -lt 1) {
            $script:SmokeCalls = 1
            Send-Event 'smoke:add' @{ url = 'https://www.figma.com/smoke-test' }
          }
          $q = New-Object System.Windows.Threading.DispatcherTimer
          $q.Interval = [TimeSpan]::FromSeconds(3)
          $q.Add_Tick({
              param($s, $e)
              $s.Stop()
              try { $script:Core.CapturePreviewAsync([Microsoft.Web.WebView2.Core.CoreWebView2CapturePreviewImageFormat]::Png, (New-Object System.IO.FileStream((Join-Path $script:SmokeOut 'panel2.png'), [System.IO.FileMode]::Create))) } catch { }
              Log 'smoke done'
              Shutdown-App
            })
          $q.Start()
        }
      })
    $script:SmokeTimer.Start()
  } catch { Log ('smoke failed: ' + $_.Exception.Message) }
}

# 页面文档加载完成标记
try {
  $script:PageDocReady = $false
} catch { }

# ---------- 启动 ----------
try {
  $script:AnimTimer.Start()
  $script:BridgeTimer.Start()
  $script:PetWin.Show()
  try { $script:Panel.Show() } catch { }
  $script:Panel.Location = New-Object System.Drawing.Point(-20000, -20000)
  Set-RoundedRegion $script:Panel 16
  Log 'windows shown, entering loop'
  $t0 = New-Object System.Windows.Threading.DispatcherTimer
  $t0.Interval = [TimeSpan]::FromSeconds(1)
  $t0.Add_Tick({
      param($s, $e)
      $s.Stop()
      Show-Bubble '双击搜索 · 右键管理' $false
    })
  $t0.Start()
  if ($script:SmokeFlag) {
    $wd = New-Object System.Windows.Threading.DispatcherTimer
    $wd.Interval = [TimeSpan]::FromSeconds(35)
    $wd.Add_Tick({
        param($s, $e)
        $s.Stop()
        Log 'smoke watchdog fired'
        Shutdown-App
      })
    $wd.Start()
  }
  Schedule-Quote (Get-Random -Minimum 7000 -Maximum 11000)
  $script:App.Run()
} catch {
  Log ('run failed: ' + $_.Exception.Message)
}
Log '---------- mini exit ----------'
