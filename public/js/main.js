document.addEventListener("DOMContentLoaded", () => {

    // ===============================
    // BURGER MENU
    // ===============================
    const burger = document.querySelector(".burger");
    const nav = document.querySelector("nav");

    const mobileMenu = document.getElementById("mobile-menu");

    // Added here so every page's menu gets them
    [nav, mobileMenu].filter(Boolean).forEach(menu => {
        [["Get Involved", "/pages/join.html"], ["Log In", "/pages/login.html"]].forEach(([label, href]) => {
            const link = document.createElement("a");
            link.href = href;
            link.textContent = label;
            menu.appendChild(link);
        });
    });

    if (burger) {
        burger.addEventListener("click", () => {
            if (mobileMenu) {
                mobileMenu.classList.toggle("open");
            } else {
                nav.style.display = nav.style.display === "flex" ? "none" : "flex";
            }
        });
    }

    // ===============================
    // GIVEBUTTER DONATE BUTTON
    // ===============================
    const donate = document.getElementById("givebutter-link");
    if (donate) {
        const url = window.BCO_CONFIG?.GIVEBUTTER_URL;
        if (url) {
            donate.disabled = false;
            donate.textContent = "Donate with Givebutter";
            donate.addEventListener("click", () => { location.href = url; });
        }
    }

    // ===============================
    // MULTIPLE DROPDOWNS (INDEX PAGE)
    // ===============================
    document.querySelectorAll(".category").forEach(button => {
        button.addEventListener("click", () => {

            const targetId = button.getAttribute("data-target");
            const box = document.getElementById(targetId);
            if (!box) return;

            // Close all other dropdowns
            document.querySelectorAll(".hidden-content").forEach(section => {
                if (section !== box) {
                    section.style.display = "none";
                }
            });

            // Toggle selected dropdown
            box.style.display = box.style.display === "block" ? "none" : "block";

            // Smooth scroll
            if (box.style.display === "block") {
                setTimeout(() => {
                    box.scrollIntoView({ behavior: "smooth", block: "start" });
                }, 150);
            }
        });
    });

    // ===============================
    // POPUPS (OTHER PAGES)
    // ===============================
    document.querySelectorAll("[data-popup]").forEach(btn => {
        btn.addEventListener("click", () => {
            const popup = document.getElementById(btn.dataset.popup);
            popup.style.display = "flex";
        });
    });

    document.querySelectorAll(".close-popup").forEach(btn => {
        btn.addEventListener("click", () => {
            btn.closest(".popup").style.display = "none";
        });
    });

});
