#!/usr/bin/env pwsh
<#
.SYNOPSIS
    Audited Git Commit - Review and approve each staged change before committing

.DESCRIPTION
    Shows each staged file with:
    - Size
    - Owner/modification time
    - Risk assessment
    - Requires explicit approval before commit

.USAGE
    .\commit-staged.ps1 -Message "feat: add hybrid reasoning to all bots"
    .\commit-staged.ps1 -Message "fix: boot optimization" -SkipReview
    .\commit-staged.ps1 -Message "refactor: improve infrastructure" -Verbose

.AUTHOR
    Calid (Knut Tarald Hartmark Lærvåg Kirksæthres)
#>

param(
    [Parameter(Mandatory=$true)]
    [string]$Message,
    
    [switch]$SkipReview,
    [switch]$Push,
    [string]$Remote = "origin",
    [string]$Branch = "main"
)

$ErrorActionPreference = "Stop"

function Write-Section { Write-Host "`n╔════════════════════════════════════════╗" -ForegroundColor Cyan; Write-Host "║ $($args | Join-String -Property ToString) " -ForegroundColor Cyan; Write-Host "╚════════════════════════════════════════╝`n" -ForegroundColor Cyan }
function Write-Success { Write-Host "  ✓ $args" -ForegroundColor Green }
function Write-Warn { Write-Host "  ⚠ $args" -ForegroundColor Yellow }
function Write-Error { Write-Host "  ✗ $args" -ForegroundColor Red }
function Write-Info { Write-Host "  → $args" -ForegroundColor Cyan }

function Get-FileSizeFormatted {
    param([long]$Size)
    if ($Size -gt 1MB) { return "{0:N2} MB" -f ($Size / 1MB) }
    if ($Size -gt 1KB) { return "{0:N2} KB" -f ($Size / 1KB) }
    return "$Size B"
}

function Assess-FileRisk {
    param([string]$Path)
    
    $name = Split-Path $Path -Leaf
    $ext = [System.IO.Path]::GetExtension($Path)
    
    $riskFactors = @()
    
    # High-risk file types
    if ($ext -in '.ps1', '.sh', '.bat', '.env', '.yml', '.yaml') {
        $riskFactors += "Config/Script file"
    }
    
    # Critical paths
    if ($Path -match '(package\.json|tsconfig|Dockerfile|fly\.toml|docker-compose)') {
        $riskFactors += "Critical configuration"
    }
    
    # Large files
    if ((Get-Item $Path).Length -gt 1MB) {
        $riskFactors += "Large file (>1MB)"
    }
    
    if ($riskFactors.Count -gt 0) {
        return ("HIGH", $riskFactors -join ", ")
    }
    
    return ("LOW", "Standard code file")
}

function Format-FileInfo {
    param([string]$Path)
    
    $item = Get-Item $Path -Force
    $size = Get-FileSizeFormatted $item.Length
    $modified = $item.LastWriteTime.ToString("yyyy-MM-dd HH:mm:ss")
    $risk, $reason = Assess-FileRisk $Path
    
    $riskColor = if ($risk -eq "HIGH") { "Red" } else { "Green" }
    
    Write-Host "  📄 $Path" -ForegroundColor Cyan
    Write-Host "     Size: $size | Modified: $modified" -ForegroundColor Gray
    Write-Host "     Risk: " -NoNewline
    Write-Host $risk -ForegroundColor $riskColor
    Write-Host "     Reason: $reason" -ForegroundColor Gray
}

function Get-StagedFiles {
    $output = git diff --staged --name-only 2>&1
    if ($LASTEXITCODE -ne 0) {
        Write-Error "Not a git repository or git error"
        throw "Git command failed"
    }
    
    return $output | Where-Object { $_ }
}

function Request-FileApproval {
    param([string]$Path, [int]$Index, [int]$Total)
    
    Write-Host "`n[$Index/$Total] Approve file?" -ForegroundColor Yellow
    
    $options = @(
        [System.Management.Automation.Host.ChoiceDescription]::new("&Yes", "Include in commit"),
        [System.Management.Automation.Host.ChoiceDescription]::new("&No", "Skip file"),
        [System.Management.Automation.Host.ChoiceDescription]::new("&View", "Show diff"),
        [System.Management.Automation.Host.ChoiceDescription]::new("&Quit", "Abort commit")
    )
    
    $choice = $host.UI.PromptForChoice("", "Choose action:", $options, 0)
    
    switch ($choice) {
        0 { return "approved" }
        1 { return "skipped" }
        2 {
            Write-Info "Showing diff for $Path..."
            git diff --staged -- $Path | head -50
            Write-Info "Continue..."
            return Request-FileApproval $Path $Index $Total
        }
        3 { throw "Commit aborted by user" }
    }
}

function Main {
    Write-Section "GIT AUDITED COMMIT"
    
    # Verify git status
    try {
        git status --short | Out-Null
    } catch {
        Write-Error "Not in a git repository"
        throw "Git error"
    }
    
    # Get staged files
    $stagedFiles = Get-StagedFiles
    
    if (-not $stagedFiles) {
        Write-Warn "No staged changes to commit"
        return
    }
    
    if ($stagedFiles -is [string]) {
        $stagedFiles = @($stagedFiles)
    }
    
    Write-Section "STAGED CHANGES ($($stagedFiles.Count) files)"
    
    # Show summary
    $totalSize = 0
    foreach ($file in $stagedFiles) {
        $totalSize += (Get-Item $file -Force).Length
    }
    
    Write-Info "Total: $($stagedFiles.Count) files, $(Get-FileSizeFormatted $totalSize)"
    Write-Info "Message: $Message"
    
    # Review each file
    if (-not $SkipReview) {
        Write-Section "FILE-BY-FILE REVIEW"
        
        $approved = @()
        $skipped = @()
        
        for ($i = 0; $i -lt $stagedFiles.Count; $i++) {
            $file = $stagedFiles[$i]
            Format-FileInfo $file
            
            $approval = Request-FileApproval $file ($i + 1) $stagedFiles.Count
            
            if ($approval -eq "approved") {
                $approved += $file
            } elseif ($approval -eq "skipped") {
                $skipped += $file
            }
        }
        
        if ($approved.Count -eq 0) {
            Write-Error "No files approved for commit"
            return
        }
        
        Write-Section "REVIEW SUMMARY"
        Write-Success "Approved: $($approved.Count)"
        if ($skipped.Count -gt 0) {
            Write-Warn "Skipped: $($skipped.Count)"
        }
        
        # Reset skipped files
        if ($skipped.Count -gt 0) {
            Write-Info "Resetting skipped files..."
            foreach ($file in $skipped) {
                git reset HEAD -- $file 2>&1 | Out-Null
            }
        }
    } else {
        Write-Warn "Skipping file review (--SkipReview flag)"
    }
    
    # Final confirmation
    Write-Section "FINAL CONFIRMATION"
    
    $options = @(
        [System.Management.Automation.Host.ChoiceDescription]::new("&Commit", "Create commit"),
        [System.Management.Automation.Host.ChoiceDescription]::new("&Cancel", "Abort commit")
    )
    
    $choice = $host.UI.PromptForChoice("", "Create commit?", $options, 0)
    
    if ($choice -ne 0) {
        Write-Error "Commit aborted by user"
        return
    }
    
    # Commit
    Write-Info "Committing..."
    git commit -m $Message 2>&1 | Tee-Object -Variable commitOutput | Out-Null
    
    if ($LASTEXITCODE -eq 0) {
        Write-Success "Commit created"
        git log --oneline -1
    } else {
        Write-Error "Commit failed"
        throw "Git commit error"
    }
    
    # Push if requested
    if ($Push) {
        Write-Section "PUSHING TO REMOTE"
        
        Write-Info "Pushing to $Remote/$Branch..."
        git push $Remote $Branch 2>&1 | Tee-Object -Variable pushOutput | Out-Null
        
        if ($LASTEXITCODE -eq 0) {
            Write-Success "Pushed to $Remote/$Branch"
        } else {
            Write-Error "Push failed"
            throw "Git push error"
        }
    }
    
    Write-Section "COMPLETE"
    Write-Success "Commit successful: $Message"
    if ($Push) {
        Write-Success "Pushed to $Remote/$Branch"
    }
}

# Run
try {
    Main
} catch {
    Write-Error "Error: $_"
    exit 1
}
