param(
    [ValidateSet("Release", "RelWithDebInfo", "Debug")]
    [string]$BuildType = "Release",
    [switch]$Reconfigure
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path

# Find an unused drive letter to map the project root without spaces in paths.
$usedLetters = (Get-PSDrive -PSProvider FileSystem).Name
$driveLetter = @("W","V","U","T","S","R","Q","P","O","N","M") | Where-Object { $_ -notin $usedLetters } | Select-Object -First 1
$mapped = $false

if (-not (Test-Path "W:\ppsspp-src\CMakeLists.txt")) {
    if (-not $driveLetter) {
        throw "No free drive letter available for subst."
    }
    $drive = "${driveLetter}:"
    subst $drive $ProjectRoot
    $mapped = $true
} else {
    $drive = "W:"
}

try {
    $env:EMSDK = "$drive/toolchain/emsdk"
    $env:EMSDK_NODE = "$drive\toolchain\emsdk\node\24.19.0_64bit\node.exe"
    $env:EMSDK_PYTHON = "$drive\toolchain\emsdk\python\3.13.3_64bit\python.exe"
    $env:PATH = "$drive\toolchain\emsdk;$drive\toolchain\emsdk\upstream\emscripten;$drive\toolchain\emsdk\node\24.19.0_64bit\bin;C:\msys64\mingw64\bin;" + $env:PATH

    $buildDir = "$drive/build-wasm"
    if ($Reconfigure -or -not (Test-Path "$buildDir/build.ninja")) {
        & "$drive\toolchain\emsdk\upstream\emscripten\emcmake.bat" "C:\msys64\mingw64\bin\cmake.exe" `
            -S "$drive/ppsspp-src" `
            -B $buildDir `
            -G Ninja `
            -DCMAKE_MAKE_PROGRAM=C:/msys64/mingw64/bin/ninja.exe `
            -DCMAKE_BUILD_TYPE=$BuildType `
            -DUSING_GLES2=ON `
            -DUSING_EGL=OFF `
            -DVULKAN=OFF `
            -DUSE_NO_MMAP=ON `
            -DUSE_FFMPEG=ON `
            -DUSE_DISCORD=OFF `
            -DUSE_MINIUPNPC=OFF `
            -DUSE_SYSTEM_LIBPNG=OFF `
            -DUSE_SYSTEM_LIBZIP=OFF `
            -DUSE_SYSTEM_ZSTD=OFF `
            -DUSE_SYSTEM_SNAPPY=OFF `
            -DUSE_SYSTEM_LIBCHDR=OFF `
            -DUSE_SYSTEM_RAPIDJSON=OFF `
            -DUSE_CCACHE=OFF `
            -DUNITTEST=OFF `
            -DATLAS_TOOL=OFF `
            -DWASM_MAX_PERF=ON `
            -DWASM_ENABLE_LTO=OFF `
            -DWASM_MALLOC=mimalloc
    }

    & "C:\msys64\mingw64\bin\ninja.exe" -C $buildDir PPSSPPSDL
    if ($LASTEXITCODE -ne 0) {
        throw "Ninja build failed with exit code $LASTEXITCODE"
    }

    $outWasmDir = Join-Path $ProjectRoot "web\wasm"
    New-Item -ItemType Directory -Force -Path $outWasmDir | Out-Null
    foreach ($artifact in @("PPSSPPSDL.js", "PPSSPPSDL.wasm", "PPSSPPSDL.data", "PPSSPPSDL.worker.js")) {
        $src = Join-Path "$buildDir" $artifact
        if (Test-Path $src) {
            Copy-Item $src (Join-Path $outWasmDir $artifact) -Force
            Write-Host "Copied $artifact -> web\wasm\$artifact"
        }
    }
}
finally {
    if ($mapped) {
        subst $drive /D | Out-Null
    }
}
