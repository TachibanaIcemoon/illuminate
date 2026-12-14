[CmdletBinding()]
param([string]$OriginalLogo)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$source = Join-Path $PSScriptRoot '../public/brand/illuminate.png'
$target = Join-Path $PSScriptRoot '../build/illuminate.ico'

if (-not $OriginalLogo) {
    & node (Join-Path $PSScriptRoot 'render-brand-icon.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'Unable to render the illuminate vector mark.' }
} else {
    $originalPath = (Resolve-Path -LiteralPath $OriginalLogo).Path
    $original = [Drawing.Bitmap]::new($originalPath)
    try {
        if ($original.Width -ne 1254 -or $original.Height -ne 1254) {
            throw 'The crop is defined for the supplied 1254 × 1254 logo.png.'
        }
        # This square contains the full emblem and ends above the first line of the wordmark.
        $bounds = [Drawing.Rectangle]::new(324,199,608,608)
        $artwork = $original.Clone($bounds,[Drawing.Imaging.PixelFormat]::Format32bppArgb)
        $tile = [Drawing.Bitmap]::new($bounds.Width,$bounds.Height,[Drawing.Imaging.PixelFormat]::Format32bppArgb)
        $shape = [Drawing.Drawing2D.GraphicsPath]::new()
        try {
            $diameter = 288
            $farEdge = $bounds.Width - $diameter
            $shape.AddArc(0,0,$diameter,$diameter,180,90)
            $shape.AddArc($farEdge,0,$diameter,$diameter,270,90)
            $shape.AddArc($farEdge,$farEdge,$diameter,$diameter,0,90)
            $shape.AddArc(0,$farEdge,$diameter,$diameter,90,90)
            $shape.CloseFigure()

            $graphics = [Drawing.Graphics]::FromImage($tile)
            $texture = [Drawing.TextureBrush]::new($artwork)
            try {
                $graphics.Clear([Drawing.Color]::Transparent)
                $graphics.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
                $graphics.FillPath($texture,$shape)
            } finally {
                $texture.Dispose()
                $graphics.Dispose()
            }
            $tile.Save($source,[Drawing.Imaging.ImageFormat]::Png)
        } finally {
            $shape.Dispose()
            $tile.Dispose()
            $artwork.Dispose()
        }
    } finally {
        $original.Dispose()
    }
}

$signature = [Convert]::ToHexString([IO.File]::ReadAllBytes($source)[0..7])
if ($signature -ne '89504E470D0A1A0A') { throw 'The brand asset must be a PNG.' }

$image = [Drawing.Image]::FromFile($source)
try {
    $frames = foreach ($size in @(16,24,32,48,64,128,256)) {
        $bitmap = [Drawing.Bitmap]::new($size,$size,[Drawing.Imaging.PixelFormat]::Format32bppArgb)
        $graphics = [Drawing.Graphics]::FromImage($bitmap)
        $buffer = [IO.MemoryStream]::new()
        try {
            $graphics.Clear([Drawing.Color]::Transparent)
            $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
            $graphics.PixelOffsetMode = [Drawing.Drawing2D.PixelOffsetMode]::Half
            $scale = $size / [Math]::Max($image.Width,$image.Height)
            $width = [int][Math]::Round($image.Width * $scale)
            $height = [int][Math]::Round($image.Height * $scale)
            $graphics.DrawImage($image,[Drawing.Rectangle]::new(
                [int][Math]::Floor(($size-$width)/2),[int][Math]::Floor(($size-$height)/2),$width,$height))
            $bitmap.Save($buffer,[Drawing.Imaging.ImageFormat]::Png)
            [PSCustomObject]@{ Size = $size; Bytes = $buffer.ToArray() }
        } finally {
            $graphics.Dispose()
            $bitmap.Dispose()
            $buffer.Dispose()
        }
    }
    $writer = [IO.BinaryWriter]::new([IO.File]::Create($target))
    try {
        $writer.Write([uint16]0)
        $writer.Write([uint16]1)
        $writer.Write([uint16]$frames.Count)
        $offset = 6 + 16 * $frames.Count
        foreach ($frame in $frames) {
            $sizeByte = [byte]($frame.Size % 256)
            $writer.Write($sizeByte)
            $writer.Write($sizeByte)
            $writer.Write([uint16]0)
            $writer.Write([uint16]1)
            $writer.Write([uint16]32)
            $writer.Write([uint32]$frame.Bytes.Length)
            $writer.Write([uint32]$offset)
            $offset += $frame.Bytes.Length
        }
        foreach ($frame in $frames) { $writer.Write([byte[]]$frame.Bytes) }
    } finally { $writer.Dispose() }
} finally { $image.Dispose() }
